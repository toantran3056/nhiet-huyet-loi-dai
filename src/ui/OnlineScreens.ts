import { t } from '../i18n';
import type { CharacterVariant } from '../render/character';
import { CHARACTERS, DEFAULT_CHARACTER_ID, getCharacter } from '../sim/characters';
import type { BalanceId, TamLoSubSkillId } from '../sim/types';
import { createTamLoSubSkillPicker, type TamLoSubSkillPickerHandle } from './TamLoSubSkillPicker';
import { normalizeTamLoSubSkills } from '../sim/tamLo/subSkills';
import { createCharacterInfoPanel, type CharacterInfoPanelHandle } from './characterInfoPanel';
import { createBotCharSelect, createCharacterPicker, type CharacterPickerHandle } from './CharacterPicker';
import {
  LOBBY_NICK_MAX,
  LOBBY_PASSWORD_MAX,
  LOBBY_ROOM_NAME_MAX,
  LOBBY_TLC_TEAM_MAX,
  isAutoFillMode,
  sanitizeNickname,
  type LobbyBotDifficulty,
  type LobbyGameMode,
  type LobbyRoomSummary,
  type LobbyRoomView,
  type LobbySlotView,
} from '../net/protocol';
import { fitPanel, keepPanelsFitted } from './fitPanel';
import styles from './styles/ui.module.css';
import { isTouchFirstDevice } from './TouchControls';
import { attachCloudCorners, createLockSvg } from './svgIcons';
import { bindUiHoverAudio, type UiAudioController } from './uiAudio';

export interface OnlineScreenHandle {
  mount(container: HTMLElement): void;
  unmount(): void;
}

const MODE_LABEL_KEYS = {
  loiDai: 'online.modeLoiDai',
  theLucChien: 'online.modeTheLucChien',
  tamLo: 'online.modeTamLo',
} as const satisfies Record<LobbyGameMode, string>;

const BOT_DIFF_LABEL_KEYS = {
  easy: 'select.diffEasy',
  normal: 'select.diffNormal',
  hard: 'select.diffHard',
} as const satisfies Record<LobbyBotDifficulty, string>;

const cls = (...names: Array<string | undefined>): string => names.filter(Boolean).join(' ');

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
  testid?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (testid) node.dataset.testid = testid;
  return node;
}

interface BtnKit {
  button(label: string, className: string, testid: string, onClick: () => void): HTMLButtonElement;
  dispose(): void;
}

/** Buttons with click sound + hover audio, tracked so re-renders can release listeners. */
function createBtnKit(uiAudio: UiAudioController): BtnKit {
  let cleanups: Array<() => void> = [];
  return {
    button(label, className, testid, onClick): HTMLButtonElement {
      const b = el('button', className, label, testid);
      b.type = 'button';
      const fn = (ev: Event): void => {
        ev.stopPropagation();
        uiAudio.playClick();
        onClick();
      };
      b.addEventListener('click', fn);
      cleanups.push(bindUiHoverAudio(b, uiAudio), () => b.removeEventListener('click', fn));
      return b;
    },
    dispose(): void {
      for (const fn of cleanups) fn();
      cleanups = [];
    },
  };
}

function backdropWith(card: HTMLElement, testid: string): HTMLDivElement {
  const root = el('div', cls(styles.overlayRoot, styles.onlineBackdrop), undefined, testid);
  root.appendChild(card);
  return root;
}

function makeCard(narrow: boolean): HTMLDivElement {
  const card = el(
    'div',
    cls(styles.scrollCard, styles.onlineCard, narrow ? styles.onlineCardNarrow : undefined, styles.overlayInteractive)
  );
  attachCloudCorners(card);
  return card;
}

function stopKeys(input: HTMLInputElement): void {
  // Keep typing from reaching global game hotkeys.
  input.addEventListener('keydown', (e) => e.stopPropagation());
  input.addEventListener('keyup', (e) => e.stopPropagation());
}

export function describeLobbyError(code: string, fallback: string): string {
  const key = `online.err.${code}`;
  const text = t(key);
  return text === key ? fallback || code : text;
}

// ------------------------------------------------------------------ nickname

export interface OnlineNickScreenOptions {
  readonly uiAudio: UiAudioController;
  readonly initialNick: string;
  readonly onSubmit: (nick: string) => void;
  readonly onBack: () => void;
}

export function createOnlineNickScreen(opts: OnlineNickScreenOptions): OnlineScreenHandle {
  let root: HTMLDivElement | null = null;
  const kit = createBtnKit(opts.uiAudio);
  return {
    mount(container: HTMLElement): void {
      if (root) return;
      const card = makeCard(true);
      const title = el('h2', styles.teamLobbyTitle, t('online.nickTitle'));
      const hint = el('p', styles.onlineHint, t('online.nickHint'));
      const input = el('input', styles.onlineInput, undefined, 'online-nick-input');
      input.type = 'text';
      input.maxLength = LOBBY_NICK_MAX;
      input.placeholder = t('online.nickPlaceholder');
      input.value = opts.initialNick;
      input.autocomplete = 'off';
      stopKeys(input);
      const err = el('p', styles.onlineError, '', 'online-nick-error');
      const submit = (): void => {
        const nick = sanitizeNickname(input.value);
        if (nick.length < 1) {
          err.textContent = t('online.nickInvalid');
          return;
        }
        opts.onSubmit(nick);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          opts.uiAudio.playClick();
          submit();
        }
      });
      const row = el('div', cls(styles.onlineBtnRow, styles.onlineBtnRowEnd));
      row.append(
        kit.button(t('online.back'), styles.btnSecondary ?? '', 'online-nick-back', opts.onBack),
        kit.button(t('online.nickOk'), styles.btnPrimary ?? '', 'online-nick-ok', submit)
      );
      card.append(title, hint, input, err, row);
      root = backdropWith(card, 'online-nick');
      container.appendChild(root);
      input.focus();
    },
    unmount(): void {
      kit.dispose();
      root?.remove();
      root = null;
    },
  };
}

// ------------------------------------------------------------------ lobby (room list + create)

export interface OnlineLobbyScreenOptions {
  readonly uiAudio: UiAudioController;
  readonly nick: string;
  readonly serverUrl: string;
  readonly onCreate: (name: string, password: string, rounds: number, mode: LobbyGameMode) => void;
  readonly onJoin: (roomId: string, password: string) => void;
  readonly onRefresh: () => void;
  readonly onBack: () => void;
}

export interface OnlineLobbyScreenHandle extends OnlineScreenHandle {
  setRooms(rooms: readonly LobbyRoomSummary[]): void;
  setError(message: string | null): void;
}

export function createOnlineLobbyScreen(opts: OnlineLobbyScreenOptions): OnlineLobbyScreenHandle {
  let root: HTMLDivElement | null = null;
  let listEl: HTMLDivElement | null = null;
  let errEl: HTMLParagraphElement | null = null;
  let pwBox: HTMLDivElement | null = null;
  let pwInput: HTMLInputElement | null = null;
  let pwLabel: HTMLElement | null = null;
  let pendingRoom: LobbyRoomSummary | null = null;
  let lastRooms: readonly LobbyRoomSummary[] = [];
  const staticKit = createBtnKit(opts.uiAudio);
  const rowKit = createBtnKit(opts.uiAudio);

  const askPassword = (room: LobbyRoomSummary): void => {
    pendingRoom = room;
    if (pwBox && pwInput && pwLabel) {
      pwLabel.textContent = t('online.enterPassword', { name: room.name });
      pwBox.style.display = 'flex';
      pwInput.value = '';
      pwInput.focus();
    }
  };

  const joinRoom = (room: LobbyRoomSummary): void => {
    if (room.locked) askPassword(room);
    else opts.onJoin(room.id, '');
  };

  const renderRows = (): void => {
    if (!listEl) return;
    rowKit.dispose();
    if (lastRooms.length === 0) {
      listEl.replaceChildren(el('div', styles.onlineEmpty, t('online.noRooms'), 'online-no-rooms'));
      return;
    }
    const rows = lastRooms.map((r) => {
      const row = el('div', styles.onlineRoomRow, undefined, `room-row-${r.id}`);
      row.dataset.roomId = r.id;
      const lock = el('span');
      if (r.locked) {
        const svg = createLockSvg();
        svg.setAttribute('class', styles.onlineLockIcon ?? '');
        svg.dataset.testid = 'room-lock';
        lock.title = t('online.locked');
        lock.appendChild(svg);
      }
      const name = el('span', styles.onlineRoomName, r.name);
      const mode: LobbyGameMode = r.mode ?? 'loiDai';
      const isTlc = isAutoFillMode(mode);
      const modeBadge = el(
        'span',
        cls(styles.onlineModeBadge, isTlc ? styles.onlineModeBadgeTlc : undefined),
        t(MODE_LABEL_KEYS[mode] ?? 'online.modeLoiDai'),
        `room-mode-${r.id}`
      );
      // Older servers omit `fighters`; fall back so the row still renders.
      const fc = r.fighters ?? [r.humans, 0];
      const size = el(
        'span',
        styles.onlineRoomMeta,
        isTlc
          ? t('online.tlcTeamsValue', { a: fc[0], b: fc[1], n: r.size || LOBBY_TLC_TEAM_MAX })
          : t('online.teamsValue', { a: fc[0], b: fc[1] })
      );
      const humans = el('span', styles.onlineRoomMeta, t('online.humansOnly', { h: r.humans }));
      const status = el(
        'span',
        r.stage === 'waiting' ? styles.onlineStatusWaiting : styles.onlineStatusPlaying,
        t(r.stage === 'waiting' ? 'online.status.waiting' : 'online.status.playing')
      );
      const join = rowKit.button(
        t('online.join'),
        cls(styles.btnSecondary, styles.onlineBtnSmall),
        `room-join-${r.id}`,
        () => joinRoom(r)
      );
      join.disabled = r.stage !== 'waiting' || fc[0] + fc[1] >= r.slots;
      row.append(lock, modeBadge, name, size, humans, status, join);
      return row;
    });
    listEl.replaceChildren(...rows);
  };

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      const card = makeCard(false);

      const top = el('div', styles.teamLobbyTopBar);
      const titleBox = el('div');
      titleBox.append(
        el('h2', styles.teamLobbyTitle, t('online.lobbyTitle')),
        el('p', styles.onlineHint, `${t('online.greeting', { nick: opts.nick })} · ${opts.serverUrl}`)
      );
      const topBtns = el('div', styles.onlineBtnRow);
      topBtns.append(
        staticKit.button(t('online.refresh'), cls(styles.btnSecondary, styles.onlineBtnSmall), 'btn-refresh-rooms', () =>
          opts.onRefresh()
        ),
        staticKit.button(t('online.back'), cls(styles.btnSecondary, styles.onlineBtnSmall), 'btn-lobby-back', opts.onBack)
      );
      top.append(titleBox, topBtns);

      listEl = el('div', styles.onlineRoomList, undefined, 'online-room-list');

      // password prompt (hidden until a locked room is chosen)
      pwBox = el('div', styles.onlineForm, undefined, 'join-password-box');
      pwBox.style.display = 'none';
      pwLabel = el('span', styles.onlineFieldLabel, '');
      pwInput = el('input', styles.onlineInput, undefined, 'join-pw-input');
      pwInput.type = 'password';
      pwInput.maxLength = LOBBY_PASSWORD_MAX;
      pwInput.autocomplete = 'off';
      stopKeys(pwInput);
      const submitPw = (): void => {
        if (!pendingRoom || !pwInput) return;
        opts.onJoin(pendingRoom.id, pwInput.value);
      };
      pwInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submitPw();
      });
      const pwRow = el('div', styles.onlineBtnRow);
      pwRow.append(
        staticKit.button(t('online.join'), cls(styles.btnPrimary, styles.onlineBtnSmall), 'join-pw-ok', submitPw),
        staticKit.button(t('online.cancel'), cls(styles.btnSecondary, styles.onlineBtnSmall), 'join-pw-cancel', () => {
          pendingRoom = null;
          if (pwBox) pwBox.style.display = 'none';
        })
      );
      pwBox.append(pwLabel, pwInput, pwRow);

      // create form
      const form = el('div', styles.onlineForm, undefined, 'create-room-form');
      form.style.display = 'none';
      const nameField = el('label', styles.onlineField);
      const nameInput = el('input', styles.onlineInput, undefined, 'create-name');
      nameInput.type = 'text';
      nameInput.maxLength = LOBBY_ROOM_NAME_MAX;
      nameInput.value = t('online.roomDefault', { nick: opts.nick }).slice(0, LOBBY_ROOM_NAME_MAX);
      stopKeys(nameInput);
      nameField.append(el('span', styles.onlineFieldLabel, t('online.roomName')), nameInput);
      const pwField = el('label', styles.onlineField);
      const createPw = el('input', styles.onlineInput, undefined, 'create-pw');
      createPw.type = 'password';
      createPw.maxLength = LOBBY_PASSWORD_MAX;
      createPw.autocomplete = 'off';
      stopKeys(createPw);
      pwField.append(el('span', styles.onlineFieldLabel, t('online.password')), createPw);

      let curMode: LobbyGameMode = 'loiDai';
      const modeBtns = new Map<LobbyGameMode, HTMLButtonElement>();
      let curRounds = 3;
      const roundBtns = new Map<number, HTMLButtonElement>();
      const roundRow = el('div', styles.teamSizeRow);
      const tlcHint = el('div', styles.onlineHint, t('online.tlcCreateHint'), 'create-tlc-hint');
      const paintChoices = (): void => {
        for (const [m, b] of modeBtns) {
          b.className = cls(styles.teamSizeBtn, m === curMode ? styles.teamSizeBtnActive : undefined);
        }
        for (const [n, b] of roundBtns) {
          b.className = cls(styles.teamSizeBtn, n === curRounds ? styles.teamSizeBtnActive : undefined);
        }
        roundRow.style.display = isAutoFillMode(curMode) ? 'none' : 'inline-flex';
        tlcHint.style.display = isAutoFillMode(curMode) ? 'block' : 'none';
        tlcHint.textContent = t(curMode === 'tamLo' ? 'online.tamLoCreateHint' : 'online.tlcCreateHint');
      };
      const modeRow = el('div', styles.teamSizeRow);
      modeRow.appendChild(el('span', styles.teamSizeLabel, `${t('online.mode')}:`));
      for (const [m, labelKey] of [
        ['loiDai', 'online.modeLoiDai'],
        ['theLucChien', 'online.modeTheLucChien'],
        ['tamLo', 'online.modeTamLo'],
      ] as const) {
        const b = staticKit.button(t(labelKey), styles.teamSizeBtn ?? '', `create-mode-${m}`, () => {
          curMode = m;
          paintChoices();
        });
        modeBtns.set(m, b);
        modeRow.appendChild(b);
      }

      roundRow.appendChild(el('span', styles.teamSizeLabel, `${t('online.rounds')}:`));
      for (const n of [1, 3, 5]) {
        const b = staticKit.button(t('online.roundsValue', { n }), styles.teamSizeBtn ?? '', `create-rounds-${n}`, () => {
          curRounds = n;
          paintChoices();
        });
        roundBtns.set(n, b);
        roundRow.appendChild(b);
      }
      paintChoices();
      form.append(nameField, pwField, modeRow, roundRow, tlcHint);

      let formOpen = false;
      const submitCreate = (): void => {
        opts.onCreate(nameInput.value, createPw.value, isAutoFillMode(curMode) ? 1 : curRounds, curMode);
      };
      const cancelBtn = staticKit.button(t('online.cancel'), styles.btnSecondary ?? '', 'create-cancel', () => {
        setFormOpen(false);
      });
      cancelBtn.style.display = 'none';
      const setFormOpen = (open: boolean): void => {
        formOpen = open;
        form.style.display = open ? 'flex' : 'none';
        cancelBtn.style.display = open ? '' : 'none';
        if (open) {
          if (pwBox) {
            pendingRoom = null;
            pwBox.style.display = 'none';
          }
          nameInput.focus();
        }
      };
      const onFormKey = (e: KeyboardEvent): void => {
        if (e.key === 'Enter') {
          e.preventDefault();
          opts.uiAudio.playClick();
          submitCreate();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          opts.uiAudio.playClick();
          setFormOpen(false);
        }
      };
      nameInput.addEventListener('keydown', onFormKey);
      createPw.addEventListener('keydown', onFormKey);

      const createBtn = staticKit.button(
        t('online.createRoom'),
        cls(styles.btnPrimary, styles.onlineLobbyCreateBtn),
        'btn-create-room',
        () => {
          if (!formOpen) {
            setFormOpen(true);
            return;
          }
          submitCreate();
        }
      );
      const footerActions = el('div', styles.onlineBtnRow);
      footerActions.append(cancelBtn, createBtn);

      errEl = el('p', styles.onlineError, '', 'online-error');
      card.append(top, el('h3', styles.onlineHint, t('online.roomList')), listEl, pwBox, form, errEl, footerActions);
      root = backdropWith(card, 'online-lobby');
      container.appendChild(root);
      renderRows();
    },
    setRooms(rooms): void {
      lastRooms = rooms;
      renderRows();
      if (pendingRoom && !rooms.some((r) => r.id === pendingRoom?.id) && pwBox) {
        pendingRoom = null;
        pwBox.style.display = 'none';
      }
    },
    setError(message): void {
      if (errEl) errEl.textContent = message ?? '';
    },
    unmount(): void {
      staticKit.dispose();
      rowKit.dispose();
      root?.remove();
      root = null;
      listEl = null;
      errEl = null;
      pwBox = null;
      pwInput = null;
      pwLabel = null;
    },
  };
}

// ------------------------------------------------------------------ room (2-column Xanh / Do)

export interface OnlineRoomScreenOptions {
  readonly uiAudio: UiAudioController;
  readonly onSwitchTeam: (team: 0 | 1) => void;
  readonly onReady: (ready: boolean) => void;
  readonly onAddBot: (slot: number, diff: LobbyBotDifficulty) => void;
  readonly onRemoveBot: (slot: number) => void;
  readonly onKick: (slot: number) => void;
  readonly onCharacter: (slot: number, characterId: string, subSkills?: readonly [TamLoSubSkillId, TamLoSubSkillId]) => void;
  readonly onSetMode?: (mode: LobbyGameMode, tlcTeamSize?: number, botDiff?: LobbyBotDifficulty) => void;
  /** 16r: kept optional for caller compatibility; room balance UI is retired and rooms always use v2. */
  readonly onSetBalance?: (balance: 'v1' | 'v2') => void;
  /** Renders or resolves a full-body character portrait PNG data URL for the room's right panel. */
  readonly onRenderPortrait?: (characterId: string, variant: CharacterVariant) => Promise<string | null> | string | null;
  readonly onStart: () => void;
  readonly onLeave: () => void;
}

export interface OnlineRoomScreenHandle extends OnlineScreenHandle {
  setRoom(room: LobbyRoomView): void;
  setError(message: string | null): void;
}

const DIFF_CHOICES: ReadonlyArray<readonly [LobbyBotDifficulty, string]> = [
  ['easy', 'select.diffEasy'],
  ['normal', 'select.diffNormal'],
  ['hard', 'select.diffHard'],
];

function isNarrowViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(max-width: 1099px)').matches;
  }
  return typeof window.innerWidth === 'number' && window.innerWidth <= 1099;
}

/**
 * Phone held sideways (or a small tablet): same three panels as on a computer in a compact size - characters on the left, teams in
 * the middle, the chosen character's picture and skills on the right.
 */
function isCompactRoom(): boolean {
  if (!isTouchFirstDevice() || !isNarrowViewport() || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(orientation: landscape) and (min-width: 600px)').matches;
}

export function createOnlineRoomScreen(opts: OnlineRoomScreenOptions): OnlineRoomScreenHandle {
  let root: HTMLDivElement | null = null;
  let leftPanel: HTMLDivElement | null = null;
  let rightPanel: HTMLDivElement | null = null;
  let leftPicker: CharacterPickerHandle | null = null;
  let subSkillPicker: TamLoSubSkillPickerHandle | null = null;
  let charInfo: CharacterInfoPanelHandle | null = null;
  let portraitWrap: HTMLDivElement | null = null;
  let portraitImg: HTMLImageElement | null = null;
  let portraitSeq = 0;
  let lastPortraitKey: string | null = null;
  let lastSideChar: string | null = null;
  let lastSideBalance: BalanceId | null = null;
  let lastSideTamLo = false;
  let titleEl: HTMLElement | null = null;
  let metaEl: HTMLElement | null = null;
  let modeLoiDaiBtn: HTMLButtonElement | null = null;
  let modeTlcBtn: HTMLButtonElement | null = null;
  let modeTamLoBtn: HTMLButtonElement | null = null;
  let botDiffWrap: HTMLDivElement | null = null;
  const botDiffBtns = new Map<LobbyBotDifficulty, HTMLButtonElement>();
  let tlcSizeWrap: HTMLDivElement | null = null;
  let tlcSizeSelect: HTMLSelectElement | null = null;
  let tlcSizeOptions: HTMLOptionElement[] = [];
  let blueCol: HTMLDivElement | null = null;
  let redCol: HTMLDivElement | null = null;
  let footer: HTMLDivElement | null = null;
  let errEl: HTMLParagraphElement | null = null;
  let current: LobbyRoomView | null = null;
  const staticKit = createBtnKit(opts.uiAudio);
  const dynKit = createBtnKit(opts.uiAudio);
  let extraCleanups: Array<() => void> = [];

  /** Character cards for a slot (narrow-screen fallback for own slot). Online, only `available` characters are selectable. */
  const charPicker = (s: LobbySlotView): HTMLElement =>
    createCharacterPicker({
      selectedId: s.char ?? DEFAULT_CHARACTER_ID,
      isSelectable: (id) => CHARACTERS[id]?.available === true,
      onPick: (id) => opts.onCharacter(s.slot, id),
      testIdPrefix: `slot-${s.slot}-char`,
      compact: true,
    }).element;

  const badge = (text: string, extra?: string): HTMLSpanElement => el('span', cls(styles.onlineBadge, extra), text);

  const slotRow = (room: LobbyRoomView, s: LobbySlotView, narrow: boolean): HTMLDivElement => {
    const row = el('div', styles.lobbySlotRow, undefined, `slot-${s.slot}`);
    row.dataset.kind = s.kind;
    const top = el('div', styles.lobbySlotTop);

    if (s.kind === 'human') {
      row.classList.add(styles.onlineSlotHuman ?? '');
      top.appendChild(el('div', styles.lobbySlotName, s.name, `slot-${s.slot}-name`));
      const badges = el('div', styles.onlineSlotActions);
      if (s.slot === room.mySlot) badges.appendChild(badge(t('online.you')));
      if (s.isHost) badges.appendChild(badge(t('online.host')));
      if (!s.connected) badges.appendChild(badge(t('online.offlineBadge'), styles.onlineBadgeOff));
      else if (s.onSummary) {
        row.style.opacity = '0.55';
        badges.appendChild(badge(t('online.onSummaryBadge'), styles.onlineBadgeOff));
      } else if (s.ready) badges.appendChild(badge(t('online.readyBadge'), styles.onlineBadgeReady));
      else badges.appendChild(badge(t('online.waitingBadge')));
      top.appendChild(badges);
      row.appendChild(top);
      if (s.slot === room.mySlot) {
        if (narrow) {
          row.appendChild(charPicker(s));
        }
        const other: 0 | 1 = s.team === 0 ? 1 : 0;
        const otherFull = room.slots.filter((x) => x.team === other && x.kind !== 'empty').length >= room.size;
        const sw = dynKit.button(
          t(other === 0 ? 'online.joinBlue' : 'online.joinRed'),
          styles.lobbyDiffBtn ?? '',
          `btn-join-team-${other}`,
          () => opts.onSwitchTeam(other)
        );
        sw.disabled = otherFull || room.stage !== 'waiting';
        const swRow = el('div', styles.onlineSlotActions);
        if (!narrow) {
          const myChar = getCharacter(s.char).id;
          swRow.appendChild(el('span', styles.onlineHint, t(`char.${myChar}`), `slot-${s.slot}-char-name`));
        }
        swRow.appendChild(sw);
        row.appendChild(swRow);
      }
      if (room.isHost && s.slot !== room.mySlot) {
        const actions = el('div', styles.onlineSlotActions);
        actions.appendChild(
          dynKit.button(t('online.kick'), styles.lobbyDiffBtn ?? '', `slot-${s.slot}-kick`, () => opts.onKick(s.slot))
        );
        row.appendChild(actions);
      }
      return row;
    }

    if (s.kind === 'bot' && s.diff) {
      top.appendChild(el('div', styles.lobbySlotName, s.name, `slot-${s.slot}-name`));
      if (room.isHost) {
        const sel = createBotCharSelect({
          selectedId: s.char ?? DEFAULT_CHARACTER_ID,
          isSelectable: (id) => CHARACTERS[id]?.available === true,
          onPick: (id) => opts.onCharacter(s.slot, id),
          testId: `slot-${s.slot}-char-select`,
        });
        sel.style.flex = 'none';
        sel.style.width = '7.2rem';
        top.appendChild(sel);
      } else if (s.char) {
        top.appendChild(el('span', styles.onlineHint, t(`char.${s.char}`), `slot-${s.slot}-char-name`));
      }
      row.appendChild(top);
      if (room.isHost) {
        const diffRow = el('div', styles.lobbyDiffRow);
        for (const [dVal, dKey] of DIFF_CHOICES) {
          diffRow.appendChild(
            dynKit.button(
              t(dKey),
              cls(styles.lobbyDiffBtn, dVal === s.diff ? styles.lobbyDiffBtnActive : undefined),
              `slot-${s.slot}-diff-${dVal}`,
              () => opts.onAddBot(s.slot, dVal)
            )
          );
        }
        diffRow.appendChild(
          dynKit.button('×', styles.lobbyDiffBtn ?? '', `slot-${s.slot}-remove`, () =>
            opts.onRemoveBot(s.slot)
          )
        );
        row.appendChild(diffRow);
      }
      return row;
    }

    return row;
  };

  const updatePortrait = (charId: string, variant: CharacterVariant, narrow: boolean): void => {
    if (!portraitWrap || !portraitImg) return;
    if (narrow) {
      portraitWrap.style.display = 'none';
      return;
    }
    const renderFn = opts.onRenderPortrait;
    if (!renderFn) {
      portraitWrap.style.display = 'none';
      portraitImg.style.display = 'none';
      return;
    }
    const key = `${charId}:${variant}`;
    if (key === lastPortraitKey) {
      portraitWrap.style.display = portraitWrap.dataset.state === 'error' ? 'none' : '';
      return;
    }
    lastPortraitKey = key;
    const seq = ++portraitSeq;
    portraitWrap.style.display = '';
    portraitWrap.dataset.state = 'loading';
    portraitImg.style.display = 'none';
    portraitImg.alt = t('online.portraitAlt', { name: t(getCharacter(charId, 'v2').nameKey) });

    const applyUrl = (url: string | null): void => {
      if (seq !== portraitSeq || !portraitWrap || !portraitImg) return;
      if (url) {
        portraitImg.src = url;
        portraitImg.style.display = 'block';
        portraitWrap.style.display = '';
        portraitWrap.dataset.state = 'ready';
      } else {
        if (typeof portraitImg.removeAttribute === 'function') {
          portraitImg.removeAttribute('src');
        } else {
          portraitImg.src = '';
        }
        portraitImg.style.display = 'none';
        portraitWrap.style.display = 'none';
        portraitWrap.dataset.state = 'error';
      }
    };

    try {
      const result = renderFn(charId, variant);
      if (result === null || typeof result === 'string') {
        applyUrl(result);
      } else {
        void result.then(applyUrl, () => applyUrl(null));
      }
    } catch {
      applyUrl(null);
    }
  };

  const render = (): void => {
    const room = current;
    if (!room || !blueCol || !redCol || !footer) return;
    dynKit.dispose();
    const roomMode: LobbyGameMode = room.mode ?? 'loiDai';
    const isTlc = roomMode === 'theLucChien';
    const isTamLo = roomMode === 'tamLo';
    const autoFill = isAutoFillMode(roomMode);
    const canEdit = room.isHost && room.stage === 'waiting' && (room.waitingBack ?? 0) === 0;
    if (titleEl) titleEl.textContent = t('online.roomTitle', { name: room.name });
    if (metaEl) {
      metaEl.textContent = isTamLo
        ? `${t('online.roomMetaTamLo', { diff: t(BOT_DIFF_LABEL_KEYS[room.botDiff ?? 'hard']) })} · ${room.id}`
        : isTlc
        ? `${t('online.roomMetaTlc', { n: room.size })} · ${room.id}`
        : `${t('online.roomMeta', { rounds: room.rounds })} · ${room.id}`;
    }
    if (modeLoiDaiBtn) {
      modeLoiDaiBtn.className = cls(styles.teamSizeBtn, roomMode === 'loiDai' ? styles.teamSizeBtnActive : undefined);
      modeLoiDaiBtn.disabled = !canEdit;
    }
    if (modeTlcBtn) {
      modeTlcBtn.className = cls(styles.teamSizeBtn, roomMode === 'theLucChien' ? styles.teamSizeBtnActive : undefined);
      modeTlcBtn.disabled = !canEdit;
    }
    if (modeTamLoBtn) {
      modeTamLoBtn.className = cls(styles.teamSizeBtn, isTamLo ? styles.teamSizeBtnActive : undefined);
      modeTamLoBtn.disabled = !canEdit;
    }
    if (botDiffWrap) botDiffWrap.style.display = isTamLo ? 'inline-flex' : 'none';
    for (const [diff, btn] of botDiffBtns) {
      btn.className = cls(styles.teamSizeBtn, diff === (room.botDiff ?? 'hard') ? styles.teamSizeBtnActive : undefined);
      btn.disabled = !canEdit;
    }
    const roomBalance: BalanceId = 'v2';
    if (tlcSizeWrap) {
      tlcSizeWrap.style.display = isTlc ? 'inline-flex' : 'none';
    }
    if (tlcSizeSelect) {
      const blueHumans = room.slots.filter((s) => s.team === 0 && s.kind === 'human').length;
      const redHumans = room.slots.filter((s) => s.team === 1 && s.kind === 'human').length;
      const minSize = Math.max(1, blueHumans, redHumans);
      for (let i = 0; i < tlcSizeOptions.length; i += 1) {
        tlcSizeOptions[i]!.disabled = i + 1 < minSize;
      }
      tlcSizeSelect.value = String(room.size);
      tlcSizeSelect.disabled = !canEdit;
    }

    const compact = isCompactRoom();
    root?.classList.toggle(styles.onlineRoomCompact ?? '', compact);
    const narrow = isNarrowViewport() && !compact;
    if (leftPanel) leftPanel.style.display = narrow ? 'none' : '';
    if (rightPanel) rightPanel.style.display = narrow ? 'none' : '';

    const me = room.slots[room.mySlot];
    const myChar = me?.char ?? DEFAULT_CHARACTER_ID;
    const myVariant: CharacterVariant = me?.team === 1 ? 'crimson' : 'azure';
    if (myChar !== lastSideChar) {
      leftPicker?.setSelected(myChar);
    }
    if (subSkillPicker) {
      subSkillPicker.element.style.display = isTamLo ? 'flex' : 'none';
      if (isTamLo) {
        subSkillPicker.setSelected(normalizeTamLoSubSkills(me?.subSkills, myChar));
      }
    }
    if (myChar !== lastSideChar || roomBalance !== lastSideBalance || isTamLo !== lastSideTamLo) {
      charInfo?.paint(myChar, roomBalance, isTamLo ? 'tamLo' : undefined);
      lastSideTamLo = isTamLo;
      lastSideChar = myChar;
      lastSideBalance = roomBalance;
    }
    updatePortrait(myChar, myVariant, narrow);

    const mk = (team: 0 | 1, col: HTMLDivElement): void => {
      const slots = room.slots.filter((s) => s.team === team && s.kind !== 'empty');
      const filled = slots.length;
      const hdr = el(
        'div',
        cls(styles.lobbyColHeader, team === 0 ? styles.lobbyColHeaderBlue : styles.lobbyColHeaderRed),
        `${t(team === 0 ? 'lobby.teamBlue' : 'lobby.teamRed')} (${filled}/${room.size})`
      );
      const nodes: HTMLElement[] = [hdr, ...slots.map((s) => slotRow(room, s, narrow))];
      const freeSlot = room.slots.find((s) => s.team === team && s.kind === 'empty');
      if (autoFill) {
        const botsMissing = Math.max(0, room.size - filled);
        if (botsMissing > 0) {
          nodes.push(el('div', styles.tlcAutoBotNote, t('online.tlcAutoBots', { n: botsMissing }), `team-${team}-auto-bots`));
        }
      } else if (room.isHost && freeSlot && filled < room.size) {
        const plus = dynKit.button('+', cls(styles.lobbyDiffBtn, styles.lobbyAddBotBtn), `team-${team}-add-bot`, () =>
          opts.onAddBot(freeSlot.slot, 'normal')
        );
        plus.title = t('online.addBot');
        nodes.push(plus);
      }
      col.replaceChildren(...nodes);
    };
    mk(0, blueCol);
    mk(1, redCol);

    const myReady = Boolean(me?.ready);
    const readyBtn = dynKit.button(
      myReady ? t('online.notReady') : t('online.ready'),
      cls(styles.btnJade),
      'btn-ready',
      () => opts.onReady(!myReady)
    );
    const parts: HTMLElement[] = [readyBtn];
    if (room.isHost) {
      const startBtn = dynKit.button(t('online.start'), styles.btnPrimary ?? '', 'btn-start-online', () => opts.onStart());
      startBtn.disabled = !room.canStart;
      parts.push(startBtn);
    }
    const waiting = room.waitingBack ?? 0;
    const hint = el(
      'span',
      styles.onlineHint,
      waiting > 0
        ? t('online.waitingBack', { n: waiting })
        : t(room.isHost ? (autoFill ? 'online.startHintHostTlc' : 'online.startHintHost') : 'online.startHintGuest', {
            n: room.size,
          }),
      'online-start-hint'
    );
    footer.replaceChildren(...parts, hint);
  };

  return {
    mount(container: HTMLElement): void {
      if (root) return;
      leftPanel = el(
        'div',
        cls(styles.scrollCard, styles.selectLeftPanel, styles.overlayInteractive, styles.onlineRoomLeftPanel),
        undefined,
        'online-room-left-panel'
      );
      attachCloudCorners(leftPanel);
      const rosterTitle = el('h2', styles.sectionTitle, t('select.rosterTitle'));
      leftPicker = createCharacterPicker({
        selectedId: DEFAULT_CHARACTER_ID,
        isSelectable: (id) => CHARACTERS[id]?.available === true,
        onPick: (id) => {
          if (!current) return;
          opts.uiAudio.playClick();
          opts.onCharacter(current.mySlot, id);
          if (current.stage === 'waiting') {
            lastSideChar = id;
            lastSideBalance = 'v2';
            charInfo?.paint(id, 'v2', current.mode === 'tamLo' ? 'tamLo' : undefined);
            const myVariant: CharacterVariant = current.slots[current.mySlot]?.team === 1 ? 'crimson' : 'azure';
            updatePortrait(id, myVariant, isNarrowViewport() && !isCompactRoom());
          } else {
            leftPicker?.setSelected(current.slots[current.mySlot]?.char ?? DEFAULT_CHARACTER_ID);
          }
        },
      });
      leftPicker.element.dataset.testid = 'online-room-char-picker';
      subSkillPicker = createTamLoSubSkillPicker({
        initial: normalizeTamLoSubSkills(undefined, DEFAULT_CHARACTER_ID),
        onChange: (next) => {
          if (!current || current.mode !== 'tamLo') return;
          opts.uiAudio.playClick();
          const myChar = current.slots[current.mySlot]?.char ?? DEFAULT_CHARACTER_ID;
          opts.onCharacter(current.mySlot, myChar, next);
        },
        compact: true,
      });
      subSkillPicker.element.style.display = 'none';
      leftPanel.append(rosterTitle, leftPicker.element, subSkillPicker.element);

      rightPanel = el(
        'div',
        cls(styles.scrollCard, styles.selectRightPanel, styles.overlayInteractive, styles.onlineRoomRightPanel),
        undefined,
        'online-room-right-panel'
      );
      attachCloudCorners(rightPanel);
      charInfo = createCharacterInfoPanel();
      charInfo.paint(DEFAULT_CHARACTER_ID, 'v2');
      portraitWrap = el('div', styles.onlineRoomPortraitWrap, undefined, 'online-room-portrait-wrap');
      portraitImg = document.createElement('img');
      portraitImg.className = styles.onlineRoomPortraitImg ?? '';
      portraitImg.dataset.testid = 'online-room-char-portrait';
      portraitImg.alt = '';
      portraitImg.style.display = 'none';
      portraitWrap.appendChild(portraitImg);
      if (!opts.onRenderPortrait) {
        portraitWrap.style.display = 'none';
      }
      rightPanel.append(charInfo.element, portraitWrap);

      const card = makeCard(false);
      card.classList.add(styles.teamLobbyCard ?? '', styles.onlineRoomCenterCard ?? '');
      const top = el('div', styles.teamLobbyTopBar);
      const titleBox = el('div');
      titleEl = el('h2', styles.teamLobbyTitle, '', 'room-title');
      metaEl = el('p', styles.onlineHint, '', 'room-meta');
      titleBox.append(titleEl, metaEl);
      top.append(
        titleBox,
        staticKit.button(t('online.leaveRoom'), cls(styles.btnSecondary, styles.onlineBtnSmall), 'btn-leave-room', opts.onLeave)
      );

      const configBar = el('div', styles.onlineRoomConfigBar, undefined, 'room-config-bar');
      const modeGroup = el('div', styles.teamSizeRow, undefined, 'room-mode-group');
      modeGroup.appendChild(el('span', styles.teamSizeLabel, `${t('online.mode')}:`));
      modeLoiDaiBtn = staticKit.button(t('online.modeLoiDai'), styles.teamSizeBtn ?? '', 'room-mode-loiDai', () => {
        if (current && (current.mode ?? 'loiDai') !== 'loiDai') opts.onSetMode?.('loiDai');
      });
      modeTlcBtn = staticKit.button(t('online.modeTheLucChien'), styles.teamSizeBtn ?? '', 'room-mode-theLucChien', () => {
        if (current && (current.mode ?? 'loiDai') !== 'theLucChien') opts.onSetMode?.('theLucChien');
      });
      modeTamLoBtn = staticKit.button(t('online.modeTamLo'), styles.teamSizeBtn ?? '', 'room-mode-tamLo', () => {
        if (current && current.mode !== 'tamLo') opts.onSetMode?.('tamLo');
      });
      modeGroup.append(modeLoiDaiBtn, modeTlcBtn, modeTamLoBtn);

      botDiffWrap = el('div', styles.teamSizeRow, undefined, 'room-bot-diff-wrap');
      botDiffWrap.style.display = 'none';
      botDiffWrap.appendChild(el('span', styles.teamSizeLabel, `${t('online.botDiffLabel')}:`));
      for (const diff of ['easy', 'normal', 'hard'] as const) {
        const b = staticKit.button(t(BOT_DIFF_LABEL_KEYS[diff]), styles.teamSizeBtn ?? '', `room-bot-diff-${diff}`, () => {
          if (current?.mode === 'tamLo' && current.botDiff !== diff) opts.onSetMode?.('tamLo', undefined, diff);
        });
        botDiffBtns.set(diff, b);
        botDiffWrap.appendChild(b);
      }

      tlcSizeWrap = el('div', styles.teamSizeRow, undefined, 'room-tlc-size-wrap');
      tlcSizeWrap.style.display = 'none';
      tlcSizeWrap.appendChild(el('span', styles.teamSizeLabel, `${t('online.tlcSizeLabel')}:`));
      tlcSizeSelect = document.createElement('select');
      tlcSizeSelect.className = cls(styles.botCharSelect, styles.onlineSizeSelect);
      tlcSizeSelect.dataset.testid = 'room-tlc-size';
      tlcSizeOptions = [];
      for (let n = 1; n <= LOBBY_TLC_TEAM_MAX; n += 1) {
        const opt = document.createElement('option');
        opt.value = String(n);
        opt.textContent = t('select.teamSizeValue', { n });
        tlcSizeOptions.push(opt);
        tlcSizeSelect.appendChild(opt);
      }
      const onSizeChange = (): void => {
        opts.uiAudio.playClick();
        const n = Number(tlcSizeSelect?.value);
        if (current && Number.isInteger(n) && n >= 1 && n <= LOBBY_TLC_TEAM_MAX && n !== current.size) {
          opts.onSetMode?.('theLucChien', n);
        }
      };
      const onSizeKey = (e: KeyboardEvent): void => e.stopPropagation();
      tlcSizeSelect.addEventListener('change', onSizeChange);
      tlcSizeSelect.addEventListener('keydown', onSizeKey);
      extraCleanups.push(() => {
        tlcSizeSelect?.removeEventListener('change', onSizeChange);
        tlcSizeSelect?.removeEventListener('keydown', onSizeKey);
      });
      tlcSizeWrap.appendChild(tlcSizeSelect);
      configBar.append(modeGroup, tlcSizeWrap, botDiffWrap);

      const columns = el('div', styles.lobbyColumns);
      blueCol = el('div', styles.lobbyColumn, undefined, 'lobby-col-blue');
      redCol = el('div', styles.lobbyColumn, undefined, 'lobby-col-red');
      columns.append(blueCol, redCol);
      footer = el('div', styles.onlineBtnRow);
      errEl = el('p', styles.onlineError, '', 'online-error');
      card.append(top, configBar, columns, footer, errEl);
      root = el('div', cls(styles.overlayRoot, styles.onlineBackdrop, styles.onlineRoomLayout), undefined, 'online-room');
      root.append(leftPanel, card, rightPanel);
      container.appendChild(root);

      for (const query of ['(max-width: 1099px)', '(min-width: 600px)', '(orientation: landscape)']) {
        const mql = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
        const onMediaChange = (): void => {
          if (current) render();
        };
        mql?.addEventListener?.('change', onMediaChange);
        extraCleanups.push(() => mql?.removeEventListener?.('change', onMediaChange));
      }

      extraCleanups.push(keepPanelsFitted(leftPanel, rightPanel, charInfo.element));
      render();
    },
    setRoom(room): void {
      current = room;
      render();
      // The mode may have shown or hidden the sub-skill picker.
      if (leftPanel) fitPanel(leftPanel);
    },
    setError(message): void {
      if (errEl) errEl.textContent = message ?? '';
    },
    unmount(): void {
      staticKit.dispose();
      dynKit.dispose();
      for (const fn of extraCleanups) fn();
      extraCleanups = [];
      portraitSeq += 1;
      lastPortraitKey = null;
      portraitImg = null;
      portraitWrap = null;
      charInfo?.dispose();
      charInfo = null;
      leftPicker = null;
      subSkillPicker = null;
      leftPanel?.remove();
      leftPanel = null;
      rightPanel?.remove();
      rightPanel = null;
      root?.remove();
      root = null;
      current = null;
      lastSideChar = null;
      lastSideBalance = null;
      titleEl = metaEl = null;
      modeLoiDaiBtn = modeTlcBtn = modeTamLoBtn = null;
      botDiffWrap = null;
      botDiffBtns.clear();
      tlcSizeWrap = null;
      tlcSizeSelect = null;
      tlcSizeOptions = [];
      blueCol = redCol = null;
      footer = null;
      errEl = null;
    },
  };
}
