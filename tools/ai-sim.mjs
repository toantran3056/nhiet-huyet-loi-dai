import { createServer } from 'vite';

const MATCHES_PER_PAIR = 50;
const BASE_SEED = 20261205;
const MAX_ROUND_SEC = 300;
const MAX_TICKS_PER_ROUND = 60 * MAX_ROUND_SEC;

function pct(val) {
  return `${(val * 100).toFixed(1)}%`;
}

function pad(str, width, alignRight = false) {
  const s = String(str);
  if (s.length >= width) return s;
  const spaces = ' '.repeat(width - s.length);
  return alignRight ? spaces + s : s + spaces;
}

async function main() {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const { runAiPairSimulation, runTeamAiSimulation } = await vite.ssrLoadModule('/src/game/aiSim.ts');

    const pairs = [
      { label: 'Khó vs Dễ', p1Level: 'hard', p2Level: 'easy', swapAiSeeds: false, baseSeed: BASE_SEED },
      { label: 'Khó vs Thường', p1Level: 'hard', p2Level: 'normal', swapAiSeeds: false, baseSeed: BASE_SEED + 10000 },
      { label: 'Thường vs Dễ', p1Level: 'normal', p2Level: 'easy', swapAiSeeds: false, baseSeed: BASE_SEED + 20000 },
      { label: 'Dễ vs Dễ', p1Level: 'easy', p2Level: 'easy', swapAiSeeds: false, baseSeed: BASE_SEED + 30000 },
      { label: 'Dễ vs Dễ (đổi phía)', p1Level: 'easy', p2Level: 'easy', swapAiSeeds: true, baseSeed: BASE_SEED + 30000 },
      { label: 'Thường vs Thường', p1Level: 'normal', p2Level: 'normal', swapAiSeeds: false, baseSeed: BASE_SEED + 40000 },
      { label: 'Thường vs Thường (đổi)', p1Level: 'normal', p2Level: 'normal', swapAiSeeds: true, baseSeed: BASE_SEED + 40000 },
      { label: 'Khó vs Khó', p1Level: 'hard', p2Level: 'hard', swapAiSeeds: false, baseSeed: BASE_SEED + 50000 },
      { label: 'Khó vs Khó (đổi phía)', p1Level: 'hard', p2Level: 'hard', swapAiSeeds: true, baseSeed: BASE_SEED + 50000 },
    ];

    const results = pairs.map((cfg) =>
      runAiPairSimulation({
        ...cfg,
        matchCount: MATCHES_PER_PAIR,
        maxTicksPerRound: MAX_TICKS_PER_ROUND,
      })
    );

    console.log(`\n=== MÔ PHỎNG CÂN BẰNG AI (Bo3 · ${MATCHES_PER_PAIR} trận seed cố định / cặp · giới hạn ${MAX_ROUND_SEC}s/hiệp) ===\n`);
    const headers = [
      pad('Cặp đấu', 25),
      pad('P1 thắng', 9, true),
      pad('P2 thắng', 9, true),
      pad('Hiệp TB', 8, true),
      pad('Hiệp Max', 9, true),
      pad('Kẹp (P1/P2)', 13, true),
      pad('Tỉ lệ kẹp (P1 / P2)', 21, true),
      pad('Xịt (P1/P2)', 13, true),
      pad('Chạm 300s', 10, true),
    ];
    console.log(headers.join(' | '));
    console.log('-'.repeat(headers.join(' | ').length));

    for (const r of results) {
      const kepPair = `${r.p1KepTotal}/${r.p2KepTotal}`;
      const ratePair = `${r.p1KepAttempts > 0 ? pct(r.p1KepHitRate) : '—'} / ${r.p2KepAttempts > 0 ? pct(r.p2KepHitRate) : '—'}`;
      const whiffPair = `${r.p1WhiffTotal}/${r.p2WhiffTotal}`;
      console.log(
        [
          pad(r.label, 25),
          pad(pct(r.p1WinRate), 9, true),
          pad(pct(r.p2WinRate), 9, true),
          pad(`${r.avgRoundDurationSec.toFixed(1)}s`, 8, true),
          pad(`${r.maxRoundDurationSec.toFixed(1)}s`, 9, true),
          pad(kepPair, 13, true),
          pad(ratePair, 21, true),
          pad(whiffPair, 13, true),
          pad(r.timedOutRounds, 10, true),
        ].join(' | ')
      );
    }

    const byLabel = Object.fromEntries(results.map((r) => [r.label, r]));
    const hardVsEasy = byLabel['Khó vs Dễ'];
    const hardVsNormal = byLabel['Khó vs Thường'];
    const normalVsEasy = byLabel['Thường vs Dễ'];
    const normalMirror = byLabel['Thường vs Thường'];
    const hardMirror = byLabel['Khó vs Khó'];
    const hardMirrorSwap = byLabel['Khó vs Khó (đổi phía)'];

    const normalAttempts =
      hardVsNormal.p2KepAttempts +
      normalVsEasy.p1KepAttempts +
      normalMirror.p1KepAttempts +
      normalMirror.p2KepAttempts;
    const normalKeps =
      hardVsNormal.p2KepTotal +
      normalVsEasy.p1KepTotal +
      normalMirror.p1KepTotal +
      normalMirror.p2KepTotal;
    const normalKepRate = normalAttempts > 0 ? normalKeps / normalAttempts : 0;

    const hardAttempts =
      hardVsEasy.p1KepAttempts +
      hardVsNormal.p1KepAttempts +
      hardMirror.p1KepAttempts +
      hardMirror.p2KepAttempts;
    const hardKeps =
      hardVsEasy.p1KepTotal +
      hardVsNormal.p1KepTotal +
      hardMirror.p1KepTotal +
      hardMirror.p2KepTotal;
    const hardKepRate = hardAttempts > 0 ? hardKeps / hardAttempts : 0;

    const normalDecidedMatches = normalVsEasy.p1Wins + normalVsEasy.p2Wins;
    const normalDecidedWinRate =
      normalDecidedMatches > 0 ? normalVsEasy.p1Wins / normalDecidedMatches : 0;
    const hardMatches = [hardVsEasy, hardVsNormal, hardMirror, hardMirrorSwap];

    const checks = [
      {
        name: 'Khó vs Dễ: Khó thắng >= 80%',
        measured: pct(hardVsEasy.p1WinRate),
        pass: hardVsEasy.p1WinRate >= 0.8,
      },
      {
        name: 'Khó vs Thường: Khó thắng >= 60%',
        measured: pct(hardVsNormal.p1WinRate),
        pass: hardVsNormal.p1WinRate >= 0.6,
      },
      {
        name: 'Thường vs Dễ: Thường thắng >= 65% (trên trận có kết quả)',
        measured: `${pct(normalDecidedWinRate)} (${normalVsEasy.p1Wins}/${normalDecidedMatches}, tổng ${pct(normalVsEasy.p1WinRate)})`,
        pass: normalDecidedMatches > 0 && normalDecidedWinRate >= 0.65,
      },
      {
        name: 'Khó vs Khó: P1 thắng 35-65% (gốc & đổi phía)',
        measured: `${pct(hardMirror.p1WinRate)} / ${pct(hardMirrorSwap.p1WinRate)}`,
        pass:
          hardMirror.p1WinRate >= 0.35 &&
          hardMirror.p1WinRate <= 0.65 &&
          hardMirrorSwap.p1WinRate >= 0.35 &&
          hardMirrorSwap.p1WinRate <= 0.65,
      },
      {
        name: 'Tỉ lệ kẹp trúng Thường: 45-65%',
        measured: `${pct(normalKepRate)} (${normalKeps}/${normalAttempts})`,
        pass: normalKepRate >= 0.45 && normalKepRate <= 0.65,
      },
      {
        name: 'Tỉ lệ kẹp trúng Khó: >= 85%',
        measured: `${pct(hardKepRate)} (${hardKeps}/${hardAttempts})`,
        pass: hardKepRate >= 0.85,
      },
      {
        name: `Khó vs *: không chạm giới hạn ${MAX_ROUND_SEC}s/hiệp`,
        measured: `${hardMatches.reduce((s, r) => s + r.timedOutRounds, 0)} hiệp / ${hardMatches.reduce((s, r) => s + r.timedOutMatches, 0)} trận`,
        pass: hardMatches.every((r) => r.timedOutRounds === 0 && r.timedOutMatches === 0),
      },
    ];

    console.log('\n=== KIỂM TRA TIÊU CHÍ CÂN BẰNG ===');
    let allPass = true;
    for (const c of checks) {
      if (!c.pass) allPass = false;
      console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.name} -> ${c.measured}`);
    }

    // 5v5 team simulation benchmark
    const teamMatches = 25;
    const teamHardVsEasy = runTeamAiSimulation({
      label: 'Khó×5 vs Dễ×5',
      team0Levels: ['hard', 'hard', 'hard', 'hard', 'hard'],
      team1Levels: ['easy', 'easy', 'easy', 'easy', 'easy'],
      matchCount: teamMatches,
      baseSeed: BASE_SEED + 70000,
      maxTicksPerRound: MAX_TICKS_PER_ROUND,
    });
    const teamNormalMirror = runTeamAiSimulation({
      label: 'Thường×5 vs Thường×5',
      team0Levels: ['normal', 'normal', 'normal', 'normal', 'normal'],
      team1Levels: ['normal', 'normal', 'normal', 'normal', 'normal'],
      matchCount: teamMatches,
      baseSeed: BASE_SEED + 80000,
      maxTicksPerRound: MAX_TICKS_PER_ROUND,
    });
    const teamResults = [teamHardVsEasy, teamNormalMirror];

    console.log(`\n=== MÔ PHỎNG ĐẤU ĐỘI 5v5 (Bo3 · ${teamMatches} trận seed cố định / cặp · giới hạn ${MAX_ROUND_SEC}s/hiệp) ===\n`);
    const teamHeaders = [
      pad('Đội hình 5v5', 25),
      pad('Xanh thắng', 10, true),
      pad('Đỏ thắng', 9, true),
      pad('Hiệp TB', 8, true),
      pad('Hiệp Max', 9, true),
      pad('Kẹp (X/Đ)', 13, true),
      pad('Tỉ lệ kẹp (X / Đ)', 21, true),
      pad('Chạm 300s', 10, true),
    ];
    console.log(teamHeaders.join(' | '));
    console.log('-'.repeat(teamHeaders.join(' | ').length));
    for (const r of teamResults) {
      const kepPair = `${r.team0KepTotal}/${r.team1KepTotal}`;
      const ratePair = `${r.team0KepAttempts > 0 ? pct(r.team0KepHitRate) : '—'} / ${r.team1KepAttempts > 0 ? pct(r.team1KepHitRate) : '—'}`;
      console.log(
        [
          pad(r.label, 25),
          pad(pct(r.team0WinRate), 10, true),
          pad(pct(r.team1WinRate), 9, true),
          pad(`${r.avgRoundDurationSec.toFixed(1)}s`, 8, true),
          pad(`${r.maxRoundDurationSec.toFixed(1)}s`, 9, true),
          pad(kepPair, 13, true),
          pad(ratePair, 21, true),
          pad(r.timedOutRounds, 10, true),
        ].join(' | ')
      );
    }

    const teamCheck = {
      name: '5v5 Khó×5 vs Dễ×5: Khó thắng >= 80%',
      measured: pct(teamHardVsEasy.team0WinRate),
      pass: teamHardVsEasy.team0WinRate >= 0.8,
    };
    if (!teamCheck.pass) allPass = false;
    console.log(`\n=== KIỂM TRA TIÊU CHÍ ĐẤU ĐỘI 5v5 ===`);
    console.log(`[${teamCheck.pass ? 'PASS' : 'FAIL'}] ${teamCheck.name} -> ${teamCheck.measured}`);
    console.log('');

    if (!allPass) {
      process.exitCode = 1;
    }
  } finally {
    await vite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
