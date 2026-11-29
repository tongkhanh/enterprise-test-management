require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const desktop = require('../services/desktopRunnerService');
const { AutomationRun } = require('../models');

let stopping = false; let activeRun = '';
async function loop() {
  while (!stopping) {
    const run = await desktop.claimNext();
    if (!run) { await desktop.writeStatus({ activeRun: '' }); await new Promise((resolve) => setTimeout(resolve, 800)); continue; }
    activeRun = String(run._id); await desktop.writeStatus({ activeRun, engine: run.engine });
    try { await desktop.executeDesktopRun(run._id); }
    catch (error) { console.error(`[DesktopRunner] ${run._id}: ${error.message}`); await AutomationRun.updateOne({ _id: run._id, status: { $in: ['Queued', 'Preparing', 'Running', 'Collecting'] } }, { status: 'Error', error: error.message, completedAt: new Date() }); }
    finally { activeRun = ''; }
  }
}

connectDB().then(async () => { await desktop.writeStatus({ activeRun: '' }); console.log(`ETMS Desktop Runner ready · ${desktop.machine}`); loop().catch((error) => { console.error(error); process.exitCode = 1; }); });
setInterval(() => desktop.writeStatus({ activeRun }).catch(() => {}), 2000).unref();
setInterval(async () => { if (activeRun && (await AutomationRun.findById(activeRun).select('status').lean())?.status === 'Cancelled') desktop.cancelDesktopRun(activeRun); }, 1000).unref();
async function stop() { stopping = true; if (activeRun) desktop.cancelDesktopRun(activeRun); await desktop.writeStatus({ online: false, activeRun: '' }).catch(() => {}); await mongoose.disconnect(); process.exit(0); }
process.on('SIGINT', stop); process.on('SIGTERM', stop);
