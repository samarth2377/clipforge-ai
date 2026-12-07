# ClipForge AI

Local-first clip studio. Import a video, get ranked highlight clips, export them as
16:9 or 9:16 with burned-in word-by-word captions, or cut a video by editing its transcript.
Everything runs on your machine: faster-whisper for speech, FFmpeg for rendering.

## Requirements
- Python 3.9+ and Node 18+
- FFmpeg and FFprobe on your PATH (`ffmpeg -version` should work)

## Run
Windows: extract the zip, then double-click `run.bat` (it checks Python, Node and FFmpeg for you).
Open http://127.0.0.1:5173 if the browser doesn't open by itself. Or by hand, in two terminals:

    cd backend
    python -m venv venv && venv\Scripts\activate      (macOS/Linux: source venv/bin/activate)
    pip install -r requirements.txt
    uvicorn main:app --reload

    cd frontend
    npm install
    npm run dev

Open http://localhost:5173. The first transcription downloads the Whisper model once.

## Share it (other devices or the public internet)
Double-click `share.bat` (or run `share.bat yourpassword`). It builds the frontend, starts the
backend on port 8000 serving the whole app, and prints a public `https://...trycloudflare.com`
link via Cloudflare Tunnel (install once: `winget install Cloudflare.cloudflared`).

- **Same Wi-Fi only:** skip the tunnel and open `http://<your-PC-IP>:8000` on the other device
  (allow Python through Windows Firewall when asked).
- **Always set a password.** A public link lets anyone who has it upload files and use your CPU
  and disk. `CLIPFORGE_PASSWORD` turns on a browser login prompt (any username).
- Your PC must stay on while the link is in use. The free quick tunnel changes URL each run and
  caps uploads around 100 MB; use a named Cloudflare tunnel or ngrok if you need more.
- While developing with `npm run dev` from another device on your network, open
  `http://<your-PC-IP>:5173`; it finds the backend on port 8000 automatically (no password mode).

## What each part does
- **Clips**: imports a video, transcribes it, scores moments (hook, energy words, pacing,
  length) and lists the best non-overlapping ones. Hover a card to preview it.
- **Export**: 1080p, 720p or vertical 9:16 (fill the frame, or fit over a blurred backdrop),
  optional burned-in captions, optional fade in/out, adjustable start/end.
- **Text edit**: click words to strike them out (or "Remove fillers"), play the live preview,
  then render the cut video with a hard cut, crossfade, dip to black or slide between pieces
  (0.2 to 1.0 seconds).
- **Analytics / Settings**: clip ranking and export history; Whisper model and export defaults.

## Notes
- Clip scores are heuristics, not a trained model. They work best on talking content.
- Browsers preview MP4/WebM/MOV best; MKV and AVI import fine but may not preview.
- Caption font defaults to Arial. Set `CLIPFORGE_FONT` to change it. For an NVIDIA GPU set
  `CLIPFORGE_DEVICE=cuda`. `CLIPFORGE_WHISPER` sets the starting model.
- Files live in `backend/storage/` (uploads, exports, transcript cache).
