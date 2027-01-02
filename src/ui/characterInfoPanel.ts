import { t, tMode } from '../i18n';
import { DEFAULT_CHARACTER_ID, getCharacter } from '../sim/characters';
import type { BalanceId, SimMatchMode } from '../sim/types';
import styles from './styles/ui.module.css';
import { createPhongLoiSkillSvg, createSkillIcon } from './svgIcons';

export interface CharacterInfoPanelHandle {
  readonly element: HTMLElement;
  /** `mode` (108): Tam Lộ shows its own real-second lines (`charinfo.tamLo.*`) where they differ. */
  paint(id: string, balance: BalanceId, mode?: SimMatchMode): void;
  dispose(): void;
}

/** 106: writes `F1 Tên Chiêu: mô tả. Tên: mô tả.` with every name before a colon in bold. */
function fillInfoLine(line: HTMLElement, text: string): void {
  line.replaceChildren();
  const add = (part: string, bold: boolean): void => {
    if (!part) return;
    const el = document.createElement(bold ? 'strong' : 'span');
    if (bold) el.className = styles.infoName ?? '';
    el.textContent = part;
    line.appendChild(el);
  };
  const re = /(^|[.;:] )([^.;:]{2,48}:)/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const at = m.index + (m[1] ?? '').length;
    add(text.slice(last, at), false);
    add(m[2] ?? '', true);
    last = at + (m[2] ?? '').length;
    re.lastIndex = last - 1;
  }
  add(text.slice(last), false);
}

/** Shared character detail + skill/passive info block used by offline SelectScreen and online RoomScreen. */
export function createCharacterInfoPanel(): CharacterInfoPanelHandle {
  const element = document.createElement('div');
  element.className = styles.charInfoBody ?? '';

  const charHead = document.createElement('div');
  charHead.className = styles.charHeaderRow ?? '';
  const charName = document.createElement('h2');
  charName.className = styles.charNameBig ?? '';
  charName.textContent = t('char.thuong.name');
  const weaponPill = document.createElement('span');
  weaponPill.className = styles.charWeaponPill ?? '';
  weaponPill.textContent = `${t('select.weaponLabel')}: ${t('char.thuong.weapon')}`;
  charHead.append(charName, weaponPill);

  const charDesc = document.createElement('p');
  charDesc.className = styles.charDesc ?? '';
  charDesc.textContent = t('char.thuong.desc');

  const skillBox = document.createElement('div');
  skillBox.className = styles.skillBox ?? '';
  const skillHead = document.createElement('div');
  skillHead.className = styles.skillHeader ?? '';
  const skIcon = document.createElement('div');
  skIcon.className = styles.skillIconSmall ?? '';
  skIcon.appendChild(createPhongLoiSkillSvg());
  const skMeta = document.createElement('div');
  const skTitle = document.createElement('div');
  skTitle.className = styles.skillTitle ?? '';
  skTitle.textContent = `${t('select.skillLabel')}: ${t('char.thuong.skillName')}`;
  const skStats = document.createElement('div');
  skStats.className = styles.skillStats ?? '';
  skStats.textContent = t('select.skillStats');
  skMeta.append(skTitle, skStats);
  skillHead.append(skIcon, skMeta);

  const skDesc = document.createElement('div');
  skDesc.className = styles.charDesc ?? '';
  skDesc.textContent = t('char.thuong.skillDesc');

  const kepGuide = document.createElement('div');
  kepGuide.className = styles.kepCallout ?? '';
  const kepBold = document.createElement('strong');
  kepBold.textContent = `${t('select.kepGuideTitle')}: `;
  const kepSpan = document.createElement('span');
  kepSpan.textContent = t('select.kepGuideBody');
  kepGuide.append(kepBold, kepSpan);

  const procGuide = document.createElement('div');
  procGuide.className = styles.kepCallout ?? '';
  const procBold = document.createElement('strong');
  procBold.textContent = `${t('select.procGuideTitle')}: `;
  const procSpan = document.createElement('span');
  procSpan.textContent = t('select.procGuideBody');
  procGuide.append(procBold, procSpan);

  skillBox.append(skillHead, skDesc, kepGuide, procGuide);
  element.append(charHead, charDesc, skillBox);

  return {
    element,
    paint(id: string, balance: BalanceId, mode?: SimMatchMode): void {
      const resolvedId = getCharacter(id, balance).id;
      const spear = resolvedId === DEFAULT_CHARACTER_ID;
      kepGuide.style.display = spear && balance !== 'v2' ? '' : 'none';
      procGuide.style.display = spear && balance !== 'v2' ? '' : 'none';
      skStats.style.display = spear ? '' : 'none';
      skIcon.replaceChildren();
      if (spear) {
        charName.textContent = t('char.thuong.name');
        weaponPill.textContent = `${t('select.weaponLabel')}: ${t('char.thuong.weapon')}`;
        skTitle.textContent = `${t('select.skillLabel')}: ${t('char.thuong.skillName')}`;
        skIcon.appendChild(createPhongLoiSkillSvg());
        if (balance === 'v2') {
          // 16r/93a: v2 text (charinfo.v2.thietThuong.*) replaces the long v1 guide text; include F2 Kim Long Quyển.
          charDesc.textContent = t('charinfo.v2.thietThuong.desc');
          skDesc.replaceChildren();
          for (const key of ['f1', 'f2', 'pass']) {
            const line = document.createElement('div');
            fillInfoLine(line, tMode(`charinfo.thietThuong.${key}`, balance, mode));
            line.style.marginBottom = '4px';
            skDesc.appendChild(line);
          }
          return;
        }
        charDesc.textContent = t('char.thuong.desc');
        skDesc.replaceChildren();
        const f1Line = document.createElement('div');
        fillInfoLine(f1Line, t('char.thuong.skillDesc'));
        f1Line.style.marginBottom = '4px';
        const f2Line = document.createElement('div');
        fillInfoLine(f2Line, t('charinfo.thietThuong.f2'));
        skDesc.append(f1Line, f2Line);
        return;
      }
      const def = getCharacter(resolvedId, balance);
      charName.textContent = t(def.nameKey);
      weaponPill.textContent = `${t('select.weaponLabel')}: ${t(`charinfo.${resolvedId}.weapon`)}`;
      charDesc.textContent = tMode(`charinfo.${resolvedId}.desc`, balance, mode);
      skTitle.textContent = `${t('select.skillLabel')}: ${def.skills.filter(Boolean).map((sk) => t(`skill.${sk}`)).join(' · ')}`;
      const firstSkill = def.skills.find(Boolean);
      const icon = firstSkill ? createSkillIcon(firstSkill) : null;
      if (icon) skIcon.appendChild(icon);
      skDesc.replaceChildren();
      for (const key of ['f1', 'f2', 'f3', 'f4', 'pass']) {
        const text = tMode(`charinfo.${resolvedId}.${key}`, balance, mode);
        if (text === `charinfo.${resolvedId}.${key}`) continue; // line not defined for this character
        const line = document.createElement('div');
        fillInfoLine(line, text);
        line.style.marginBottom = '4px';
        skDesc.appendChild(line);
      }
    },
    dispose(): void {
      skIcon.replaceChildren();
      skDesc.replaceChildren();
      element.replaceChildren();
      element.remove();
    },
  };
}
