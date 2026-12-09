// Thu luong phu KHONG co tien trinh con: tran heap cua luong phu co chan duoc bo nho ngoai heap khong?
// node wk.cjs <phep thu> <tep>   |   node wk.cjs --loop   (vong lap vo han, huy sau 2000 ms)
const { Worker } = require('worker_threads'); const path = require('path');
const t0 = Date.now(); let peak = 0; const iv = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 10);
const end = (o) => { clearInterval(iv); console.log(JSON.stringify({ wk: process.argv.slice(2).join(' '), ms: Date.now() - t0, processPeakMB: Math.round(peak / 1048576), mainAlive: true, ...o })); process.exit(0); };
if (process.argv[2] === '--loop') {
  const w = new Worker('for(;;){}', { eval: true }); setTimeout(() => w.terminate().then(() => end({ terminated: true })), 2000);
} else if (process.argv[2] === '--heap') {
  const w = new Worker('const a=[];for(;;)a.push(new Array(1e5).fill(1))', { eval: true, resourceLimits: { maxOldGenerationSizeMb: 256 } });
  w.on('error', (e) => end({ workerError: e.code }));
} else {
  const w = new Worker(path.join(__dirname, 't.cjs'), { argv: process.argv.slice(2), resourceLimits: { maxOldGenerationSizeMb: 256 }, stdout: true });
  w.on('error', (e) => end({ workerError: e.code || String(e.message).slice(0, 80) })); w.on('exit', (c) => end({ workerExit: c }));
}
