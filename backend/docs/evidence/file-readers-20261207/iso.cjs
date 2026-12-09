// Thu cach ly: moi luot doc chay trong MOT TIEN TRINH CON; ben trong tien trinh con, viec doc chay o luong phu,
// luong chinh cua tien trinh con canh RSS toan tien trinh va tu thoat khi vuot tran. Tien trinh cha dat han gio va kill.
// node iso.cjs <phep thu trong t.cjs> <tep> [tran RSS MB=300] [han gio ms=20000]
const path = require('path');
if (process.argv[2] === '--child') {
  const { Worker } = require('worker_threads');
  const [, , , test, file, lim] = process.argv; const LIM = Number(lim) * 1048576; let peak = 0;
  const iv = setInterval(() => { const r = process.memoryUsage().rss; peak = Math.max(peak, r);
    if (r > LIM) { process.stdout.write(JSON.stringify({ child: 'RSS_LIMIT', rssMB: Math.round(r / 1048576) }) + '\n', () => process.exit(97)); clearInterval(iv); } }, 10);
  const w = new Worker(path.join(__dirname, 't.cjs'), { argv: [test, file], resourceLimits: { maxOldGenerationSizeMb: 256 } });
  w.on('error', (e) => { process.stdout.write(JSON.stringify({ child: 'WORKER_ERROR', code: e.code, msg: String(e.message).slice(0, 120) }) + '\n', () => process.exit(98)); });
  w.on('exit', () => { clearInterval(iv); process.stdout.write(JSON.stringify({ child: 'DONE', childPeakMB: Math.round(peak / 1048576) }) + '\n', () => process.exit(0)); });
} else {
  const { spawn } = require('child_process');
  const [, , test, file, lim = '300', to = '20000'] = process.argv; const t0 = Date.now(); let ppeak = 0; let out = '';
  const iv = setInterval(() => { ppeak = Math.max(ppeak, process.memoryUsage().rss); }, 10);
  const c = spawn(process.execPath, ['--max-old-space-size=256', __filename, '--child', test, file, lim], { stdio: ['ignore', 'pipe', 'ignore'] });
  let timedOut = false; const timer = setTimeout(() => { timedOut = true; c.kill('SIGKILL'); }, Number(to));
  c.stdout.on('data', (d) => { out += d; });
  c.on('exit', (code, sig) => { clearTimeout(timer); clearInterval(iv);
    const lines = out.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => { try { const o = JSON.parse(l); delete o.sample; delete o.cells; delete o.sheets; delete o.pages; delete o.blocks; return o; } catch (e) { return { raw: l.slice(0, 80) }; } });
    console.log(JSON.stringify({ iso: test, file: path.basename(file), limitMB: Number(lim), timeoutMs: Number(to), ms: Date.now() - t0, childExit: code, signal: sig, timedOut, parentPeakMB: Math.round(ppeak / 1048576), child: lines })); });
}
