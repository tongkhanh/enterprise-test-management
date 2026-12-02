const fs = require('node:fs/promises');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { setTimeout: delay } = require('node:timers/promises');

function jpegFrames(onFrame) {
  const start = Buffer.from([255, 216]);
  const end = Buffer.from([255, 217]);
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const first = buffer.indexOf(start);
      if (first === -1) { buffer = buffer.subarray(-1); return; }
      const last = buffer.indexOf(end, first + 2);
      if (last === -1) {
        buffer = buffer.length > 1_500_000 ? Buffer.alloc(0) : buffer.subarray(first);
        return;
      }
      if (last - first < 1_500_000) onFrame(buffer.subarray(first, last + 2));
      buffer = buffer.subarray(last + 2);
    }
  };
}

async function startCapture(docker, container, attemptDirectory, engine, seconds) {
  const directory = path.join(attemptDirectory, '.etms-live');
  await fs.mkdir(directory, { recursive: true });
  let source;
  let stopped = false;
  let pendingFrame;
  let frameWrite;
  const startedAt = new Date().toISOString();
  let frames = 0;
  let activity = 'Đang kết nối màn hình ' + engine;
  const writeState = async (status) => {
    const updatedAt = new Date().toISOString();
    const state = { status, activity, startedAt, updatedAt, liveAvailable: frames > 0, events: [{ at: startedAt, activity: 'Khởi chạy ' + engine }, { at: updatedAt, activity }] };
    await fs.writeFile(path.join(directory, 'state.tmp'), JSON.stringify(state));
    await fs.rename(path.join(directory, 'state.tmp'), path.join(directory, 'state.json'));
  };
  const onFrame = (value) => {
    if (stopped || frameWrite) return;
    pendingFrame = value;
    frameWrite = (async () => {
      await fs.writeFile(path.join(directory, 'frame.tmp'), pendingFrame);
      await fs.rename(path.join(directory, 'frame.tmp'), path.join(directory, 'frame.jpg'));
      if (frames++ === 0) {
        activity = 'Đang truyền màn hình ' + engine;
        await writeState('Running');
      }
    })().catch(() => {}).finally(() => { frameWrite = null; });
  };
  await writeState('Running');
  const worker = (async () => {
    const deadline = Date.now() + seconds * 1000;
    while (!stopped && Date.now() < deadline) {
      try {
        const exec = await container.exec({
          Cmd: ['ffmpeg', '-loglevel', 'error', '-f', 'x11grab', '-video_size', '1440x900', '-framerate', '4', '-i', ':99.0', '-t', String(seconds), '-vf', 'scale=1152:720', '-c:v', 'mjpeg', '-q:v', '6', '-threads', '1', '-f', 'image2pipe', 'pipe:1'],
          Env: engine === 'Cypress' ? ['XAUTHORITY=/tmp/etms-display.auth'] : [],
          AttachStdout: true, AttachStderr: true,
        });
        if (stopped) break;
        source = await exec.start({ hijack: false, stdin: false });
        if (stopped) { source.destroy(); break; }
        await new Promise((resolve) => {
          const stdout = new PassThrough();
          const stderr = new PassThrough();
          stdout.on('data', jpegFrames(onFrame));
          stderr.resume();
          source.once('end', resolve);
          source.once('close', resolve);
          source.once('error', resolve);
          docker.modem.demuxStream(source, stdout, stderr);
        });
      } catch { /* Display and container start concurrently. */ }
      if (!stopped) await delay(350);
    }
  })();
  return async (status) => {
    stopped = true;
    source?.destroy();
    await frameWrite;
    await Promise.race([worker, delay(750, undefined, { ref: false })]);
    activity = frames ? 'Hoàn tất · ' + status : 'Runner chưa truyền được khung hình · ' + status;
    await writeState(status);
    return frames;
  };
}

module.exports = { jpegFrames, startCapture };
