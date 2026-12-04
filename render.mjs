// Render sun-size-lineup.html to a 4K (2160x3840), 60 fps, 9:16 MP4 with the voiceover embedded.
// Setup:  npm i puppeteer     (ffmpeg and ffprobe on your PATH, and an internet connection for three.js and fonts)
// Usage:  node render.mjs sun-size-lineup.html voiceover.mp3 sun-4k60.mp4
// Options (env): SCALE=3 (3 = 2160x3840, 1 = 720x1280)  FPS=60  JPEG_Q=0.97
import puppeteer from 'puppeteer';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

const [, , html = 'sun-size-lineup.html', vo, out = 'sun-size-lineup-4k60.mp4'] = process.argv;
const SCALE = +(process.env.SCALE || 3), FPS = +(process.env.FPS || 60), Q = +(process.env.JPEG_Q || 0.97), SR = 48000;

const browser = await puppeteer.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.setViewport({ width: 900, height: 1400 });
await page.goto('file://' + path.resolve(html) + '?scale=' + SCALE, { waitUntil: 'networkidle0' });
await page.evaluate(() => document.fonts.ready);
const D = await page.evaluate(() => window.DURATION);
const voLen = vo ? +spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', vo]).stdout.toString() : 0;
const total = Math.max(D, voLen), N = Math.ceil(total * FPS);
console.log(`${SCALE * 720}x${SCALE * 1280} @ ${FPS} fps, ${total.toFixed(2)} s, ${N} frames`);

// 1) Effects, rendered offline by the page itself (lighter mix under narration)
const b64 = await page.evaluate(async (withVo) => {
  const a = await SFX.render(window.scoreSound, window.DURATION, 48000, { voiceover: withVo });
  const u = new Uint8Array(a.buffer); let s = '';
  for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return btoa(s);
}, !!vo);
fs.writeFileSync('sfx.f32', Buffer.from(b64, 'base64'));

// 2) ffmpeg: JPEG frames on stdin + effects + voiceover (mono voice is upmixed to stereo)
const args = ['-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', 'sfx.f32'];
if (vo) args.push('-i', vo, '-filter_complex', '[1:a]apad[s];[2:a]aformat=channel_layouts=stereo,aresample=48000[v];[s][v]amix=inputs=2:duration=longest:normalize=0[a]', '-map', '0:v', '-map', '[a]');
else args.push('-map', '0:v', '-map', '1:a', '-af', 'apad');
args.push('-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '5.2', '-r', String(FPS),
  '-c:a', 'aac', '-b:a', '256k', '-ar', '48000', '-t', total.toFixed(3), '-movflags', '+faststart', out);
const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'inherit'] });

// 3) every frame is a pure function of t
for (let i = 0; i < N; i++) {
  const jpg = await page.evaluate((t, q) => { window.seek(t); return document.getElementById('stage').toDataURL('image/jpeg', q).split(',')[1]; }, Math.min(i / FPS, D), Q);
  if (!ff.stdin.write(Buffer.from(jpg, 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
  if (i % FPS === 0) console.log(`frame ${i}/${N}`);
}
ff.stdin.end();
await new Promise((r) => ff.on('close', r));
await browser.close();
console.log('Wrote', out);
