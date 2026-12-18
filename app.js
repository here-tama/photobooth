const GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzi8CZXia2AuYICDY67-cs7d0tF-uDfZTNxK7C84p-HsN-S4rQqrHWZxQ9k2EBaAGNWbA/exec";

// Opsional: isi window.TKJ_PEER_OPTIONS sebelum app.js dimuat jika butuh TURN server sendiri
// Contoh: window.TKJ_PEER_OPTIONS = { config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'turn:...', username: '...', credential: '...' }] } };
const PEER_OPTIONS = window.TKJ_PEER_OPTIONS || undefined;

const emojis = ['😎', '🔥', '✨', '❤️', '⭐', '📸', '🎓', '🎉', '💻', '✌️', '👍', '🥰', '🤩', '🤪', '🥳', '👻', '👽', '🤖', '👾', '🎃', '👑', '💍', '💄', '💋', '👀', '🧠', '💪', '🤙', '🙌', '👐', '🌹', '🌻', '🌷', '💐', '🌸', '🍀', '🍄', '🌍', '🌙', '☀️', '⚡', '❄️', '💧', '🎈', '🎁', '🎀', '🎊', '🧸', '🖼️'];

const frames = [
    { name: 'Frame 1', file: 'frame1.png', color: 'bg-gray-200 text-black' },
    { name: 'Frame 2', file: 'frame2.png', color: 'bg-gray-800 text-white' },
    { name: 'Frame 3', file: 'frame3.png', color: 'bg-emerald-600 text-white' },
    { name: 'Frame 4', file: 'frame4.png', color: 'bg-blue-600 text-white' },
    { name: 'Frame 5', file: 'frame5.png', color: 'bg-purple-600 text-white' },
    { name: 'Frame 6', file: 'frame6.png', color: 'bg-pink-600 text-white' },
    { name: 'Frame 7', file: 'frame7.png', color: 'bg-yellow-600 text-white' }
];

const fonts = [
    { name: 'Modern', family: 'Plus Jakarta Sans' },
    { name: 'Retro', family: 'Press Start 2P' },
    { name: 'Hand', family: 'Pacifico' },
    { name: 'Bold', family: 'Righteous' },
    { name: 'Cute', family: 'Fredoka' },
    { name: 'Comic', family: 'Bangers' }
];
const colors = ['#ffffff', '#000000', '#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#f472b6', '#06b6d4'];

const STRIP_WIDTH = 306;
const STRIP_HEIGHT = 912;
const REMOTE_CHUNK_SIZE = 48 * 1024;
const TOTAL_SLOTS = 4;

let fCanvas,
    currentPhotos = [],
    isProcessing = false,
    isRestoringCanvas = false,
    isUploadingDrive = false,
    isDownloadingAll = false,
    isRemoteTransferring = false;

const video = document.getElementById('video-preview');
const videoSelect = document.getElementById('video-source');

let peer = null,
    conn = null,
    remoteOpenTimeoutId = null,
    isMirror = true,
    soundEnabled = true,
    photosTakenCount = 0;

const totalPhotosToTake = 3;
let currentFacingMode = 'user';
let audioCtx = null;

// savedSessions menyimpan preview ringan (0.5x), sessionCanvasStates menyimpan JSON penuh
let savedSessions = [null, null, null, null];
let sessionCanvasStates = [null, null, null, null];
let sessionFrames = [null, null, null, null];
let currentSlotIndex = 0;
let currentFrameFile = 'frame1.png';
let frameLoadToken = 0;
let saveDebounceTimer = null;

let selectedFont = 'Plus Jakarta Sans';
let selectedColor = '#ffffff';
let pendingDeleteIndex = null;

function showToast(message, type = 'info', duration = 3200) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const styles = {
        info: 'bg-emerald-950/90 border-emerald-500/60 text-emerald-200',
        success: 'bg-emerald-600/95 border-emerald-300/70 text-white',
        warning: 'bg-amber-900/95 border-amber-400/70 text-amber-100',
        error: 'bg-red-900/95 border-red-400/70 text-red-100'
    };
    const el = document.createElement('div');
    el.className = `toast-item px-4 py-2 rounded-xl border text-[10px] font-bold shadow-xl backdrop-blur-md text-center ${styles[type] || styles.info}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.2s ease';
        setTimeout(() => el.remove(), 220);
    }, duration);
}

function getAudioContext() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
        const AudioCtor = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioCtor();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
    }
    return audioCtx;
}

function playBeep(freq = 880, duration = 0.09, volume = 0.08) {
    if (!soundEnabled) return;
    try {
        const ctx = getAudioContext();
        if (!ctx) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(volume, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + duration);
    } catch (e) {}
}

function playShutterSound() {
    if (!soundEnabled) return;
    try {
        const ctx = getAudioContext();
        if (!ctx) return;
        const bufferSize = Math.floor(ctx.sampleRate * 0.08);
        const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
        }
        const noise = ctx.createBufferSource();
        noise.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = 0.16;
        noise.connect(gain);
        gain.connect(ctx.destination);
        noise.start();
    } catch (e) {}
}

function toggleSound() {
    soundEnabled = !soundEnabled;
    const btn = document.getElementById('btn-sound-toggle');
    if (btn) btn.textContent = soundEnabled ? '🔊' : '🔇';
    showToast(soundEnabled ? 'Suara aktif' : 'Suara dibisukan', 'info', 1600);
}

function getActiveStateId() {
    return document.querySelector('.state-screen.active-state')?.id || 'state-ready';
}

function getCleanBaseUrl() {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    return url.toString();
}

function sendRemoteMessage(payload) {
    if (conn && conn.open) {
        try {
            conn.send(payload);
            return true;
        } catch (err) {
            console.warn('Gagal mengirim pesan ke remote:', err);
        }
    }
    return false;
}

function sendActionStatus(action, status, message) {
    sendRemoteMessage({ type: 'ACTION_STATUS', action, status, message });
}

function renderLocalQr(container, text, size = 130) {
    container.innerHTML = '';
    if (typeof QRCode === 'undefined') {
        container.innerHTML = `<span class="text-[10px] text-red-600 font-bold px-2">Library QR tidak tersedia</span>`;
        return;
    }
    try {
        new QRCode(container, {
            text,
            width: size,
            height: size,
            correctLevel: QRCode.CorrectLevel ? QRCode.CorrectLevel.M : 0
        });
    } catch (err) {
        console.error('Gagal membuat QR Code:', err);
        container.innerHTML = `<span class="text-[10px] text-red-600 font-bold px-2">QR gagal dimuat</span>`;
    }
}

function openSingleQrModal(type) {
    const modal = document.getElementById('single-qr-modal');
    const title = document.getElementById('single-qr-title');
    const imgContainer = document.getElementById('single-qr-img');
    const desc = document.getElementById('single-qr-desc');
    const linkTag = document.getElementById('single-qr-link');

    let targetUrl = getCleanBaseUrl();
    if (type === 'web') {
        title.textContent = "🌐 Akses Web Link";
        desc.textContent = "Klik link atau Scan:";
    } else if (type === 'saweria') {
        title.textContent = "☕ Traktir Kopi";
        desc.textContent = "Klik link atau Scan:";
        targetUrl = "https://saweria.co/tkjsmart";
    } else if (type === 'drive') {
        title.textContent = "📁 Galeri Drive";
        desc.textContent = "Klik link atau Scan:";
        targetUrl = "https://drive.google.com/drive/folders/1SYtYtxd6RwWHI_aYYlcE6CwfAhTqMrop?usp=drive_link";
    }

    linkTag.href = targetUrl;
    linkTag.textContent = targetUrl;
    renderLocalQr(imgContainer, targetUrl, 130);
    modal.classList.remove('hidden');
}

function closeSingleQrModal() {
    document.getElementById('single-qr-modal').classList.add('hidden');
}

function showCameraError(message) {
    const banner = document.getElementById('camera-error-banner');
    const text = document.getElementById('camera-error-text');
    if (text) text.textContent = message;
    if (banner) banner.classList.remove('hidden');
}

function hideCameraError() {
    const banner = document.getElementById('camera-error-banner');
    if (banner) banner.classList.add('hidden');
}

function stopCameraStream() {
    if (video && video.srcObject) {
        video.srcObject.getTracks().forEach(t => t.stop());
        video.srcObject = null;
    }
}

async function populateVideoDevices(preferredDeviceId = '') {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter(d => d.kind === 'videoinput');
        const prevValue = preferredDeviceId || videoSelect.value;
        videoSelect.innerHTML = '';
        if (videoDevices.length === 0) {
            videoSelect.innerHTML = '<option value="">Tidak Ada Kamera</option>';
            return;
        }
        videoDevices.forEach((d, i) => {
            const o = document.createElement('option');
            o.value = d.deviceId;
            o.text = d.label || `Cam ${i + 1}`;
            videoSelect.appendChild(o);
        });
        if (prevValue && videoDevices.some(d => d.deviceId === prevValue)) {
            videoSelect.value = prevValue;
        }
    } catch (err) {
        console.warn('Gagal membaca daftar kamera:', err);
    }
}

async function getConnectedCameras() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        videoSelect.innerHTML = '<option value="">Kamera Tidak Tersedia</option>';
        return;
    }
    let tempStream = null;
    try {
        tempStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        await populateVideoDevices();
    } catch (err) {
        console.error('getConnectedCameras error:', err.name, err.message);
        let label = `Error Kamera (${err.name || 'Unknown'})`;
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            label = 'Akses Ditolak / Belum Diizinkan';
        } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
            label = 'Kamera Sedang Dipakai Aplikasi Lain';
        } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
            label = 'Kamera Tidak Ditemukan';
        } else if (err.name === 'OverconstrainedError') {
            label = 'Resolusi Kamera Tidak Didukung';
        }
        videoSelect.innerHTML = `<option value="">${label}</option>`;
    } finally {
        if (tempStream) {
            tempStream.getTracks().forEach(t => t.stop());
        }
    }
}

getConnectedCameras();
videoSelect.addEventListener('change', () => {
    if (getActiveStateId() === 'state-capture') {
        startCamera();
    }
});

function updateMirrorUI() {
    const readyBtn = document.getElementById('mirror-toggle');
    if (readyBtn) readyBtn.textContent = isMirror ? "Mode Cermin: ON" : "Mode Cermin: OFF";
    const captureBtn = document.getElementById('btn-mirror-capture');
    if (captureBtn) captureBtn.classList.toggle('mirror-btn-active', isMirror);
    if (video) video.style.transform = isMirror ? "scaleX(-1)" : "scaleX(1)";
    sendRemoteMessage({ type: 'MIRROR_STATE', isMirror });
}

function toggleMirror() {
    isMirror = !isMirror;
    updateMirrorUI();
    sendActionStatus('TOGGLE_MIRROR', 'ok', isMirror ? 'Mode cermin aktif' : 'Mode cermin nonaktif');
}

function updateCapturedThumbs() {
    const container = document.getElementById('captured-thumbs');
    if (!container) return;
    container.innerHTML = '';
    currentPhotos.forEach((src, idx) => {
        const wrap = document.createElement('div');
        wrap.className = 'relative w-16 aspect-[250/194] rounded-lg overflow-hidden border-2 border-emerald-400/80 shadow-lg bg-black';
        const img = document.createElement('img');
        img.src = src;
        img.alt = `Foto ${idx + 1}`;
        img.className = 'w-full h-full object-cover';
        const badge = document.createElement('span');
        badge.className = 'absolute bottom-0.5 right-0.5 px-1 bg-black/70 text-[8px] font-black text-emerald-300 rounded';
        badge.textContent = `${idx + 1}`;
        wrap.appendChild(img);
        wrap.appendChild(badge);
        container.appendChild(wrap);
    });
}

async function startCamera(syncMirrorWithFacing = false) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showCameraError('API kamera tidak tersedia. Pastikan dibuka lewat https:// atau http://localhost.');
        return;
    }
    hideCameraError();
    try {
        stopCameraStream();
        const constraints = {
            video: videoSelect.value
                ? { deviceId: { exact: videoSelect.value } }
                : { facingMode: currentFacingMode },
            audio: false
        };
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia(constraints);
        } catch (primaryErr) {
            if (videoSelect.value) {
                stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: currentFacingMode }, audio: false });
            } else {
                throw primaryErr;
            }
        }
        video.srcObject = stream;

        const track = stream.getVideoTracks()[0];
        const settings = track && track.getSettings ? track.getSettings() : {};
        await populateVideoDevices(settings.deviceId || '');

        if (syncMirrorWithFacing) {
            if (settings.facingMode === 'environment') isMirror = false;
            else if (settings.facingMode === 'user') isMirror = true;
        }
        updateMirrorUI();

        try {
            await video.play();
        } catch (e) {
            console.warn('Autoplay video tertahan:', e);
        }
    } catch (e) {
        console.error('Camera error:', e.name, e.message);
        let msg = 'Gagal mengakses kamera. Pastikan tidak sedang dipakai aplikasi lain.';
        if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
            msg = 'Izin kamera ditolak browser. Aktifkan izin kamera pada address bar lalu klik Coba Lagi.';
        } else if (e.name === 'NotReadableError' || e.name === 'TrackStartError') {
            msg = 'Kamera sedang dipakai aplikasi lain atau driver bermasalah.';
        } else if (e.name === 'NotFoundError' || e.name === 'DevicesNotFoundError') {
            msg = 'Perangkat kamera tidak ditemukan.';
        } else if (e.name === 'OverconstrainedError') {
            msg = 'Resolusi atau pengaturan kamera tidak didukung.';
        }
        showCameraError(msg);
        showToast(msg, 'error', 4000);
    }
}

function resetAndStart() {
    clearTimeout(saveDebounceTimer);
    savedSessions = [null, null, null, null];
    sessionCanvasStates = [null, null, null, null];
    sessionFrames = [null, null, null, null];
    currentSlotIndex = 0;
    startSequence();
}

function captureIntoSlot(index) {
    if (index < 0 || index >= TOTAL_SLOTS) return;
    flushPendingSave();
    currentSlotIndex = index;
    startSequence();
}

function changeState(id) {
    document.querySelectorAll('.state-screen').forEach(s => s.classList.remove('active-state'));
    const target = document.getElementById(id);
    if (target) target.classList.add('active-state');

    sendRemoteMessage({ type: 'STATE_CHANGE', state: id });

    if (id === 'state-capture') {
        isProcessing = false;
        photosTakenCount = 0;
        currentPhotos = [];
        updateCapturedThumbs();
        const photoIndicator = document.getElementById('photo-indicator');
        if (photoIndicator) photoIndicator.classList.add('hidden');
        const photoNum = document.getElementById('current-photo-num');
        if (photoNum) photoNum.textContent = '1';
        const btnShoot = document.getElementById('btn-shoot');
        if (btnShoot) btnShoot.style.visibility = 'visible';
        document.getElementById('capture-session-disp').textContent = currentSlotIndex + 1;
        startCamera();
    } else if (id === 'state-edit') {
        stopCameraStream();
        setTimeout(() => {
            adjustLayout();
            updateSessionUI();
        }, 100);
    } else {
        stopCameraStream();
    }
}

function startSequence() {
    changeState('state-capture');
}

function handleShootAction() {
    if (!isProcessing) takeSinglePhoto();
}

async function takeSinglePhoto() {
    if (isProcessing) return;
    try {
        isProcessing = true;
        getAudioContext();
        document.getElementById('btn-shoot').style.visibility = 'hidden';
        const cnt = document.getElementById('countdown-container');
        const txt = document.getElementById('countdown-text');
        document.getElementById('photo-indicator').classList.remove('hidden');
        document.getElementById('current-photo-num').textContent = photosTakenCount + 1;

        cnt.classList.remove('hidden');
        const steps = ["READY!!!", "3", "2", "1", "SMILE!!!"];
        for (let step of steps) {
            txt.textContent = step;
            if (step === "3" || step === "2" || step === "1") {
                playBeep(720, 0.08, 0.08);
            } else if (step === "SMILE!!!") {
                playBeep(1120, 0.12, 0.09);
            }
            await new Promise(r => setTimeout(r, (step === "READY!!!" || step === "SMILE!!!") ? 800 : 1000));
        }
        cnt.classList.add('hidden');
        playShutterSound();
        document.getElementById('flash-overlay').style.opacity = "1";

        const vw = video.videoWidth || 1280;
        const vh = video.videoHeight || 720;
        const cap = document.createElement('canvas');
        cap.width = vw;
        cap.height = vh;
        const ctx = cap.getContext('2d');

        if (video.videoWidth > 0) {
            if (isMirror) {
                ctx.translate(vw, 0);
                ctx.scale(-1, 1);
            }
            ctx.drawImage(video, 0, 0, vw, vh);
        } else {
            ctx.fillStyle = "#111";
            ctx.fillRect(0, 0, vw, vh);
            ctx.fillStyle = "#fff";
            ctx.font = "bold 40px sans-serif";
            ctx.fillText("NO CAMERA", 50, 100);
        }

        currentPhotos.push(cap.toDataURL('image/jpeg', 0.92));
        photosTakenCount++;
        updateCapturedThumbs();
        setTimeout(() => document.getElementById('flash-overlay').style.opacity = "0", 150);
        await new Promise(r => setTimeout(r, 800));

        if (photosTakenCount < totalPhotosToTake) {
            document.getElementById('btn-shoot').style.visibility = 'visible';
        } else {
            await initEditState();
        }
    } catch (err) {
        console.error(err);
        showToast('Gagal mengambil foto.', 'error');
        document.getElementById('btn-shoot').style.visibility = 'visible';
    } finally {
        if (photosTakenCount < totalPhotosToTake) isProcessing = false;
    }
}

function switchCamera() {
    if (videoSelect.options.length > 1 && videoSelect.options[0].value) {
        videoSelect.selectedIndex = (videoSelect.selectedIndex + 1) % videoSelect.options.length;
        const label = (videoSelect.options[videoSelect.selectedIndex]?.text || '').toLowerCase();
        if (label.includes('back') || label.includes('rear') || label.includes('environment')) {
            isMirror = false;
        } else if (label.includes('front') || label.includes('user')) {
            isMirror = true;
        }
        startCamera(true);
    } else {
        videoSelect.value = "";
        currentFacingMode = currentFacingMode === 'user' ? 'environment' : 'user';
        isMirror = currentFacingMode === 'user';
        startCamera(false);
    }
    sendActionStatus('SWITCH_CAM', 'ok', 'Kamera diganti');
}

async function ensureFontLoaded(fontFamily) {
    if (!document.fonts || !document.fonts.load) return;
    try {
        await Promise.all([
            document.fonts.load(`400 34px "${fontFamily}"`),
            document.fonts.load(`700 34px "${fontFamily}"`)
        ]);
    } catch (err) {
        console.warn(`Gagal memuat font ${fontFamily}:`, err);
    }
}

function preloadEditorFonts() {
    fonts.forEach(f => { ensureFontLoaded(f.family); });
}

function normalizeCanvasStack(canvas) {
    if (!canvas) return;
    const objects = canvas.getObjects().slice();
    const photos = objects.filter(o => o.isPhoto);
    const frameObjs = objects.filter(o => o.isFrame);
    const overlays = objects.filter(o => !o.isPhoto && !o.isFrame);
    const ordered = [...photos, ...frameObjs, ...overlays];
    ordered.forEach((obj, idx) => {
        canvas.moveTo(obj, idx);
    });
}

function syncToolbarFromSelection() {
    if (!fCanvas) return;
    const obj = fCanvas.getActiveObject();
    if (!obj) return;
    if (obj.type === 'i-text' && obj.fontFamily && fonts.some(f => f.family === obj.fontFamily)) {
        if (selectedFont !== obj.fontFamily) {
            selectedFont = obj.fontFamily;
            renderFontList();
        }
    }
    if ((obj.type === 'i-text' || obj.type === 'text') && typeof obj.fill === 'string') {
        const matched = colors.find(c => c.toLowerCase() === obj.fill.toLowerCase());
        if (matched && selectedColor !== matched) {
            selectedColor = matched;
            renderColorList();
        }
    }
}

function prepareCanvasForExport() {
    if (!fCanvas) return;
    const active = fCanvas.getActiveObject();
    if (active && active.isEditing && typeof active.exitEditing === 'function') {
        active.exitEditing();
    }
    fCanvas.discardActiveObject();
    fCanvas.renderAll();
}

async function initEditState() {
    if (typeof fabric === 'undefined') {
        console.error('Fabric.js belum dimuat.');
        showToast('Editor gagal dimuat (Fabric.js tidak tersedia).', 'error', 4000);
        isProcessing = false;
        document.getElementById('btn-shoot').style.visibility = 'visible';
        return;
    }
    changeState('state-edit');
    document.getElementById('current-slot-info').textContent = currentSlotIndex + 1;
    setTimeout(async () => {
        isRestoringCanvas = true;
        try {
            if (!fCanvas) {
                fCanvas = new fabric.Canvas('main-canvas', {
                    width: STRIP_WIDTH,
                    height: STRIP_HEIGHT,
                    backgroundColor: null,
                    preserveObjectStacking: true
                });
                preloadEditorFonts();
                renderEmojiList();
                renderFrameList();
                renderFontList();
                renderColorList();

                fCanvas.on('object:modified', () => scheduleSaveCanvas(300));
                fCanvas.on('object:added', () => {
                    if (!isRestoringCanvas) scheduleSaveCanvas(300);
                });
                fCanvas.on('object:removed', () => {
                    if (!isRestoringCanvas) scheduleSaveCanvas(300);
                });
                fCanvas.on('text:editing:exited', () => {
                    if (!isRestoringCanvas) scheduleSaveCanvas(200);
                });
                fCanvas.on('selection:created', syncToolbarFromSelection);
                fCanvas.on('selection:updated', syncToolbarFromSelection);
            } else {
                fCanvas.clear();
            }

            // Rasio 51mm x 152mm (306 x 912 px @ 6px/mm) selaras dengan slot frame
            const mx = 28,
                mt = 50,
                gap = 28,
                tw = 250,
                th = 194;

            for (let i = 0; i < currentPhotos.length; i++) {
                await new Promise(res => {
                    fabric.Image.fromURL(currentPhotos[i], (img, isError) => {
                        if (isError || !img) { res(); return; }
                        const sc = Math.max(tw / img.width, th / img.height);
                        const offX = (tw - img.width * sc) / 2;
                        const offY = (th - img.height * sc) / 2;
                        const topY = mt + (i * (th + gap));
                        img.set({
                            left: mx + offX,
                            top: topY + offY,
                            scaleX: sc,
                            scaleY: sc,
                            selectable: false,
                            evented: false,
                            isPhoto: true
                        });
                        img.set({
                            clipPath: new fabric.Rect({
                                left: mx,
                                top: topY,
                                width: tw,
                                height: th,
                                absolutePositioned: true
                            })
                        });
                        fCanvas.add(img);
                        res();
                    });
                });
            }

            currentFrameFile = sessionFrames[currentSlotIndex] || 'frame1.png';
            await changeFrame(currentFrameFile);
            normalizeCanvasStack(fCanvas);
        } catch (err) {
            console.error('Gagal menginisialisasi editor:', err);
            showToast('Terjadi kesalahan saat menyiapkan editor.', 'error');
        } finally {
            isRestoringCanvas = false;
            isProcessing = false;
            document.getElementById('btn-shoot').style.visibility = 'visible';
            adjustLayout();
            saveCanvasToSessionNow();
        }
    }, 100);
}

function exportCanvasPng(multiplier = 2, silent = false) {
    if (!fCanvas) return null;
    try {
        return fCanvas.toDataURL({ format: 'png', multiplier });
    } catch (err) {
        console.error('Gagal mengekspor canvas:', err);
        if (!silent) {
            if (err.name === 'SecurityError' || window.location.protocol === 'file:') {
                alert(
                    'Fitur Save/Cetak diblokir browser karena aplikasi dibuka langsung lewat file:// (Tainted Canvas).\n\n' +
                    'Jalankan aplikasi melalui web server lokal (misalnya VS Code Live Server, Laragon, XAMPP, atau http://localhost) agar fitur Save & Cetak berfungsi normal.'
                );
            } else {
                alert('Gagal mengekspor gambar: ' + err.message);
            }
        }
        return null;
    }
}

function scheduleSaveCanvas(delay = 300) {
    if (!fCanvas || isRestoringCanvas) return;
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = setTimeout(() => {
        saveCanvasToSessionNow();
    }, delay);
}

function flushPendingSave() {
    if (saveDebounceTimer) {
        clearTimeout(saveDebounceTimer);
        saveDebounceTimer = null;
        saveCanvasToSessionNow();
    }
}

function saveCanvasToSessionNow() {
    if (!fCanvas || isRestoringCanvas) return;
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = null;
    fCanvas.renderAll();

    // Preview ringan (0.5x = 153x456 px) agar UI responsif dan hemat RAM
    const preview = exportCanvasPng(0.5, true);
    if (preview) {
        savedSessions[currentSlotIndex] = preview;
    }
    sessionCanvasStates[currentSlotIndex] = JSON.stringify(
        fCanvas.toJSON(['isFrame', 'isPhoto', 'selectable', 'evented', 'absolutePositioned'])
    );
    sessionFrames[currentSlotIndex] = currentFrameFile;
    updateSessionUI();
}

function renderSessionExport(index, multiplier = 2) {
    return new Promise((resolve) => {
        if (index === currentSlotIndex && fCanvas) {
            prepareCanvasForExport();
            resolve(exportCanvasPng(multiplier, true));
            return;
        }
        const json = sessionCanvasStates[index];
        if (!json || typeof fabric === 'undefined') {
            resolve(null);
            return;
        }
        const offEl = document.createElement('canvas');
        offEl.width = STRIP_WIDTH;
        offEl.height = STRIP_HEIGHT;
        const staticCanvas = new fabric.StaticCanvas(offEl, {
            width: STRIP_WIDTH,
            height: STRIP_HEIGHT,
            backgroundColor: null
        });
        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            try { staticCanvas.dispose(); } catch (e) {}
            resolve(result);
        };
        const timer = setTimeout(() => finish(null), 10000);
        try {
            staticCanvas.loadFromJSON(json, () => {
                clearTimeout(timer);
                try {
                    normalizeCanvasStack(staticCanvas);
                    staticCanvas.renderAll();
                    finish(staticCanvas.toDataURL({ format: 'png', multiplier }));
                } catch (err) {
                    console.error(`Gagal mengekspor sesi ${index + 1}:`, err);
                    finish(null);
                }
            });
        } catch (err) {
            clearTimeout(timer);
            finish(null);
        }
    });
}

function switchSession(index) {
    if (!fCanvas || index === currentSlotIndex || !savedSessions[index]) return;
    prepareCanvasForExport();
    saveCanvasToSessionNow();
    currentSlotIndex = index;
    document.getElementById('current-slot-info').textContent = currentSlotIndex + 1;
    if (sessionCanvasStates[index]) {
        isRestoringCanvas = true;
        fCanvas.loadFromJSON(sessionCanvasStates[index], () => {
            normalizeCanvasStack(fCanvas);
            currentFrameFile = sessionFrames[index] || 'frame1.png';
            renderFrameList();
            isRestoringCanvas = false;
            fCanvas.renderAll();
            updateSessionUI();
        });
    }
}

function duplicateSession(index) {
    if (!savedSessions[index]) return;
    const emptyIndex = savedSessions.findIndex(s => s === null);
    if (emptyIndex !== -1) {
        if (index === currentSlotIndex) saveCanvasToSessionNow();
        savedSessions[emptyIndex] = savedSessions[index];
        sessionCanvasStates[emptyIndex] = sessionCanvasStates[index];
        sessionFrames[emptyIndex] = sessionFrames[index];
        updateSessionUI();
        showToast(`Sesi ${index + 1} diduplikat ke slot ${emptyIndex + 1}`, 'success', 2000);
    } else {
        showToast("Sesi penuh! Hapus salah satu sesi untuk menduplikat.", 'warning');
    }
}

function deleteSession(index) {
    pendingDeleteIndex = index;
    document.getElementById('delete-modal').classList.remove('hidden');
}

function closeDeleteModal() {
    document.getElementById('delete-modal').classList.add('hidden');
    pendingDeleteIndex = null;
}

function confirmDelete() {
    if (pendingDeleteIndex !== null) {
        const targetIndex = pendingDeleteIndex;
        if (targetIndex === currentSlotIndex) {
            clearTimeout(saveDebounceTimer);
            saveDebounceTimer = null;
        }
        savedSessions[targetIndex] = null;
        sessionCanvasStates[targetIndex] = null;
        sessionFrames[targetIndex] = null;
        closeDeleteModal();
        if (currentSlotIndex === targetIndex) {
            currentSlotIndex = targetIndex;
            startSequence();
        } else {
            updateSessionUI();
            showToast(`Sesi ${targetIndex + 1} dihapus`, 'info', 1800);
        }
    }
}

function renderEmojiList() {
    const c = document.getElementById('emoji-slider');
    if (!c) return;
    c.innerHTML = '';
    emojis.forEach(e => {
        const b = document.createElement('button');
        b.className = "flex-shrink-0 w-8 h-8 text-lg bg-white/5 hover:bg-white/20 rounded-lg border border-white/5";
        b.textContent = e;
        b.onclick = () => {
            if (!fCanvas) return;
            const t = new fabric.Text(e, { fontSize: 54, left: 120, top: 420 });
            fCanvas.add(t);
            fCanvas.setActiveObject(t);
            normalizeCanvasStack(fCanvas);
            fCanvas.requestRenderAll();
        };
        c.appendChild(b);
    });
}

function renderFrameList() {
    const c = document.getElementById('frame-slider');
    if (!c) return;
    c.innerHTML = '';
    frames.forEach(f => {
        const isActive = currentFrameFile === f.file;
        const b = document.createElement('button');
        b.className = `flex-shrink-0 px-3 py-2 text-[8px] font-bold uppercase rounded-lg border transition-all ${f.color || 'bg-white/10'} ${isActive ? 'border-emerald-300 ring-2 ring-emerald-400 scale-[1.03]' : 'border-white/10 opacity-85 hover:opacity-100'}`;
        b.textContent = f.name;
        b.onclick = () => changeFrame(f.file);
        c.appendChild(b);
    });
}

function renderFontList() {
    const c = document.getElementById('font-slider');
    if (!c) return;
    c.innerHTML = '';
    fonts.forEach(f => {
        const b = document.createElement('button');
        b.className = `flex-shrink-0 px-3 py-1 text-[9px] rounded-lg border ${selectedFont === f.family ? 'bg-emerald-500 text-white border-emerald-300' : 'bg-white/5 text-white/70 border-white/10'}`;
        b.textContent = f.name;
        b.style.fontFamily = `"${f.family}", sans-serif`;
        b.onclick = async () => {
            selectedFont = f.family;
            renderFontList();
            await ensureFontLoaded(selectedFont);
            if (!fCanvas) return;
            const o = fCanvas.getActiveObject();
            if (o && o.type === 'i-text') {
                o.set("fontFamily", selectedFont);
                o.initDimensions();
                fCanvas.requestRenderAll();
                scheduleSaveCanvas(200);
            }
        };
        c.appendChild(b);
    });
}

function renderColorList() {
    const c = document.getElementById('color-slider');
    if (!c) return;
    c.innerHTML = '';
    colors.forEach(col => {
        const b = document.createElement('button');
        b.className = `flex-shrink-0 w-6 h-6 rounded-full border-2 ${selectedColor === col ? 'border-white scale-110' : 'border-transparent opacity-80'}`;
        b.style.backgroundColor = col;
        b.onclick = () => {
            selectedColor = col;
            renderColorList();
            if (!fCanvas) return;
            const o = fCanvas.getActiveObject();
            if (o && (o.type === 'i-text' || o.type === 'text')) {
                o.set("fill", selectedColor);
                fCanvas.requestRenderAll();
                scheduleSaveCanvas(200);
            }
        };
        c.appendChild(b);
    });
}

async function addTextToCanvas() {
    if (!fCanvas) return;
    const input = document.getElementById('custom-text-input');
    const v = input.value.trim();
    if (!v) return;
    await ensureFontLoaded(selectedFont);
    const t = new fabric.IText(v, {
        left: 70,
        top: 420,
        fontSize: 34,
        fill: selectedColor,
        fontFamily: selectedFont,
        fontWeight: 'bold'
    });
    fCanvas.add(t);
    fCanvas.setActiveObject(t);
    normalizeCanvasStack(fCanvas);
    fCanvas.requestRenderAll();
    input.value = "";
}

function removeActiveObject() {
    if (!fCanvas) return;
    const activeObjects = fCanvas.getActiveObjects();
    if (!activeObjects.length) return;
    fCanvas.discardActiveObject();
    activeObjects.forEach(obj => {
        if (!obj.isFrame && !obj.isPhoto && obj.selectable !== false) {
            fCanvas.remove(obj);
        }
    });
    fCanvas.requestRenderAll();
    scheduleSaveCanvas(200);
}

function changeFrame(f) {
    if (!fCanvas) return Promise.resolve();
    const requestId = ++frameLoadToken;

    return new Promise(resolve => {
        fabric.Image.fromURL(`assets/frames/${f}`, (i, isError) => {
            if (requestId !== frameLoadToken) {
                resolve();
                return;
            }
            if (isError || !i || !i.width) {
                console.warn(`Gagal memuat frame: assets/frames/${f}`);
                showToast(`Frame "${f}" tidak ditemukan di assets/frames/`, 'warning', 3000);
                resolve();
                return;
            }
            const prevRestoring = isRestoringCanvas;
            isRestoringCanvas = true;

            fCanvas.getObjects().slice().forEach(x => {
                if (x.isFrame) fCanvas.remove(x);
            });

            i.set({
                left: 0,
                top: 0,
                scaleX: fCanvas.width / i.width,
                scaleY: fCanvas.height / i.height,
                selectable: false,
                isFrame: true,
                evented: false
            });
            fCanvas.add(i);
            normalizeCanvasStack(fCanvas);
            currentFrameFile = f;
            sessionFrames[currentSlotIndex] = f;
            renderFrameList();
            fCanvas.requestRenderAll();

            isRestoringCanvas = prevRestoring;
            if (!isRestoringCanvas) scheduleSaveCanvas(250);
            resolve();
        });
    });
}

function updateSessionUI() {
    const c = document.getElementById('session-slots-container');
    if (!c) return;
    c.innerHTML = '';
    let fc = 0;

    savedSessions.forEach((d, i) => {
        const slotEl = document.createElement('div');
        slotEl.className = `session-slot ${i === currentSlotIndex ? 'active-slot' : ''}`;

        if (d) {
            fc++;
            const img = document.createElement('img');
            img.src = d;
            img.alt = `Sesi ${i + 1}`;
            img.onclick = () => switchSession(i);

            const overlay = document.createElement('div');
            overlay.className = 'session-actions';

            const btnEdit = document.createElement('button');
            btnEdit.type = 'button';
            btnEdit.title = 'Edit Sesi';
            btnEdit.className = 'w-6 h-6 bg-emerald-500 rounded-full flex items-center justify-center text-[10px] hover:scale-110 active:scale-95 transition-transform';
            btnEdit.textContent = '✏️';
            btnEdit.onclick = (ev) => { ev.stopPropagation(); switchSession(i); };

            const btnDup = document.createElement('button');
            btnDup.type = 'button';
            btnDup.title = 'Duplikat Sesi';
            btnDup.className = 'w-6 h-6 bg-blue-500 rounded-full flex items-center justify-center text-[10px] hover:scale-110 active:scale-95 transition-transform';
            btnDup.textContent = '📄';
            btnDup.onclick = (ev) => { ev.stopPropagation(); duplicateSession(i); };

            const btnDel = document.createElement('button');
            btnDel.type = 'button';
            btnDel.title = 'Hapus Sesi';
            btnDel.className = 'w-6 h-6 bg-red-500 rounded-full flex items-center justify-center text-[10px] hover:scale-110 active:scale-95 transition-transform';
            btnDel.textContent = '🗑️';
            btnDel.onclick = (ev) => { ev.stopPropagation(); deleteSession(i); };

            overlay.append(btnEdit, btnDup, btnDel);
            slotEl.append(img, overlay);
        } else {
            const empty = document.createElement('button');
            empty.type = 'button';
            empty.title = `Ambil foto untuk slot ${i + 1}`;
            empty.className = 'flex flex-col items-center justify-center w-full h-full text-white/30 hover:text-emerald-300 text-[10px] font-bold transition-colors';
            empty.innerHTML = `<span>${i + 1}</span><span class="text-[7px] uppercase mt-0.5">+Foto</span>`;
            empty.onclick = () => captureIntoSlot(i);
            slotEl.appendChild(empty);
        }

        c.appendChild(slotEl);
    });

    document.getElementById('session-count').textContent = `${fc}/${TOTAL_SLOTS}`;
    document.getElementById('btn-next-session').style.display = fc >= TOTAL_SLOTS ? 'none' : 'flex';

    const btnDownloadAll = document.getElementById('btn-download-all');
    if (btnDownloadAll) {
        if (fc >= 2 && !isDownloadingAll) {
            btnDownloadAll.disabled = false;
            btnDownloadAll.classList.remove('opacity-50', 'cursor-not-allowed');
        } else {
            btnDownloadAll.disabled = true;
            btnDownloadAll.classList.add('opacity-50', 'cursor-not-allowed');
        }
    }

    sendRemoteMessage({ type: 'SESSION_COUNT_UPDATE', count: fc });
}

function handleNextSession() {
    flushPendingSave();
    const n = savedSessions.findIndex(s => s === null);
    if (n !== -1) {
        currentSlotIndex = n;
        startSequence();
        sendActionStatus('NEXT_SESSION', 'ok', `Lanjut ke sesi ${n + 1}`);
    } else {
        showToast("Semua 4 slot sudah penuh!", 'warning');
        sendActionStatus('NEXT_SESSION', 'error', 'Semua 4 slot sudah penuh');
    }
}

const PRINT_4R_CONFIG = {
    sheetWidthMm: 102,   // Lebar kertas 4R (ubah ke 100 atau 104 jika hasil ukur penggaris berbeda)
    sheetHeightMm: 152,  // Tinggi kertas 4R (ubah ke 148 atau 154 jika hasil ukur penggaris berbeda)
    centerGapMm: 0,      // Jarak di tengah (0 = rapat tepat di garis perforasi)
    showCutLine: false   // Ubah ke true hanya jika ingin garis bantu putus-putus tipis di tengah
};

let isPreparingPrint = false;

const PRINT_STYLES = `
    @page {
        size: ${PRINT_4R_CONFIG.sheetWidthMm}mm ${PRINT_4R_CONFIG.sheetHeightMm}mm;
        margin: 0;
    }
    * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
    }
    html, body {
        width: ${PRINT_4R_CONFIG.sheetWidthMm}mm;
        height: ${PRINT_4R_CONFIG.sheetHeightMm}mm;
        overflow: hidden;
        background: #fff;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
    }
    body.print-4r-duplicate {
        display: block;
        width: ${PRINT_4R_CONFIG.sheetWidthMm}mm;
        height: ${PRINT_4R_CONFIG.sheetHeightMm}mm;
        page-break-after: avoid;
        break-after: avoid;
        break-inside: avoid;
    }
    body.print-4r-duplicate img {
        width: ${PRINT_4R_CONFIG.sheetWidthMm}mm;
        height: ${PRINT_4R_CONFIG.sheetHeightMm}mm;
        display: block;
        object-fit: contain;
    }
`;

function getOrCreatePrintFrame() {
    let iframe = document.getElementById('printFrame');
    if (!iframe) {
        iframe = document.createElement('iframe');
        iframe.id = 'printFrame';
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = `${PRINT_4R_CONFIG.sheetWidthMm}mm`;
        iframe.style.height = `${PRINT_4R_CONFIG.sheetHeightMm}mm`;
        iframe.style.border = '0';
        iframe.style.opacity = '0';
        iframe.style.pointerEvents = 'none';
        document.body.appendChild(iframe);
    } else {
        iframe.style.width = `${PRINT_4R_CONFIG.sheetWidthMm}mm`;
        iframe.style.height = `${PRINT_4R_CONFIG.sheetHeightMm}mm`;
    }
    return iframe;
}

function composeDuplicate4R(singleDataUrl) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            try {
                const stripW = img.naturalWidth || img.width;
                const stripH = img.naturalHeight || img.height;
                const { sheetWidthMm, sheetHeightMm, centerGapMm, showCutLine } = PRINT_4R_CONFIG;

                // Pada exportCanvasPng(3): 918 x 2736 px -> 18 px/mm (hasil 4R: 1836 x 2736 px)
                const pxPerMm = stripH / sheetHeightMm;
                const canvasW = Math.round(sheetWidthMm * pxPerMm);
                const canvasH = stripH;
                const gapPx = Math.max(0, Math.round(centerGapMm * pxPerMm));
                const slotW = (canvasW - gapPx) / 2;

                // Pertahankan rasio asli strip (tetap terpusat bila ukuran kertas diganti)
                const scale = Math.min(slotW / stripW, canvasH / stripH);
                const drawW = stripW * scale;
                const drawH = stripH * scale;
                const drawY = (canvasH - drawH) / 2;
                const leftX = (slotW - drawW) / 2;
                const rightX = slotW + gapPx + (slotW - drawW) / 2;

                const out = document.createElement('canvas');
                out.width = canvasW;
                out.height = canvasH;
                const ctx = out.getContext('2d');

                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvasW, canvasH);

                // Gambar 2 strip duplikat kiri dan kanan
                ctx.drawImage(img, leftX, drawY, drawW, drawH);
                ctx.drawImage(img, rightX, drawY, drawW, drawH);

                if (showCutLine) {
                    const centerX = canvasW / 2;
                    ctx.save();
                    ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
                    ctx.lineWidth = Math.max(1, Math.round(pxPerMm * 0.2));
                    ctx.setLineDash([Math.round(pxPerMm * 2), Math.round(pxPerMm * 2)]);
                    ctx.beginPath();
                    ctx.moveTo(centerX, 0);
                    ctx.lineTo(centerX, canvasH);
                    ctx.stroke();
                    ctx.restore();
                }

                resolve(out.toDataURL('image/png'));
            } catch (err) {
                reject(err);
            }
        };
        img.onerror = () => reject(new Error('Gagal memuat gambar strip untuk duplikasi 4R.'));
        img.src = singleDataUrl;
    });
}

async function handlePrintSingleDefault() {
    if (isPreparingPrint) {
        sendActionStatus('PRINT_1', 'info', 'Sedang menyiapkan lembar cetak 4R...');
        return;
    }
    if (!fCanvas) {
        sendActionStatus('PRINT_1', 'error', 'Editor belum siap');
        return;
    }

    isPreparingPrint = true;
    try {
        prepareCanvasForExport();
        const singleStrip = exportCanvasPng(3);
        if (!singleStrip) {
            sendActionStatus('PRINT_1', 'error', 'Gagal mengekspor gambar cetak');
            return;
        }

        const sheet4R = await composeDuplicate4R(singleStrip);
        const iframe = getOrCreatePrintFrame();
        const doc = iframe.contentWindow && iframe.contentWindow.document;
        if (!doc) {
            showToast('Iframe cetak tidak dapat diakses.', 'error');
            sendActionStatus('PRINT_1', 'error', 'Iframe cetak gagal dibuka');
            return;
        }

        doc.open();
        doc.write(`<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Cetak 4R Duplikat (${PRINT_4R_CONFIG.sheetWidthMm}x${PRINT_4R_CONFIG.sheetHeightMm}mm)</title><style>${PRINT_STYLES}</style></head><body class="print-4r-duplicate"><img id="print-img" src="${sheet4R}" alt="Strip Duplikat 4R"></body></html>`);
        doc.close();

        const img = doc.getElementById('print-img');
        if (!img) return;

        await new Promise(resolve => {
            let printed = false;
            const triggerPrint = () => {
                if (printed) return;
                printed = true;
                setTimeout(() => {
                    try {
                        iframe.contentWindow.focus();
                        iframe.contentWindow.print();
                        sendActionStatus('PRINT_1', 'ok', 'Dialog cetak 4R (2 duplikat) dibuka di PC');
                    } catch (err) {
                        console.error('Gagal mencetak lewat iframe:', err);
                        showToast('Dialog cetak gagal dibuka. Periksa izin pop-up/print browser.', 'error');
                        sendActionStatus('PRINT_1', 'error', 'Dialog cetak diblokir browser');
                    } finally {
                        resolve();
                    }
                }, 120);
            };
            img.onerror = () => {
                showToast('Gambar cetak 4R gagal dimuat.', 'error');
                sendActionStatus('PRINT_1', 'error', 'Gambar cetak gagal dimuat');
                resolve();
            };
            if (img.complete) triggerPrint();
            else img.onload = triggerPrint;
        });
    } catch (err) {
        console.error('Gagal membuat layout cetak 4R:', err);
        showToast('Gagal menyiapkan lembar cetak 4R.', 'error');
        sendActionStatus('PRINT_1', 'error', 'Gagal membuat layout cetak 4R');
    } finally {
        isPreparingPrint = false;
    }
}

function dataURLToBlob(dataUrl) {
    const parts = dataUrl.split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/png';
    const bin = atob(parts[1]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
}

function triggerBlobDownload(dataUrl, filename) {
    if (!dataUrl || !dataUrl.includes(',')) return false;
    const blob = dataURLToBlob(dataUrl);
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
    return true;
}

function downloadLocal() {
    if (!fCanvas) return;
    prepareCanvasForExport();
    const dataUrl = exportCanvasPng(2);
    if (!dataUrl) return;
    triggerBlobDownload(dataUrl, `TKJ_Booth_PC_Sesi_${currentSlotIndex + 1}_${Date.now()}.png`);
    showToast(`Sesi ${currentSlotIndex + 1} diunduh!`, 'success', 2000);
}

async function downloadAllLocal() {
    if (isDownloadingAll) return;
    isDownloadingAll = true;
    flushPendingSave();
    updateSessionUI();

    try {
        const indices = savedSessions
            .map((s, idx) => (s !== null ? idx : -1))
            .filter(idx => idx !== -1);

        if (!indices.length) {
            exportCanvasPng(2);
            return;
        }

        let exportedCount = 0;
        for (const idx of indices) {
            const fullDataUrl = await renderSessionExport(idx, 2);
            if (fullDataUrl) {
                triggerBlobDownload(fullDataUrl, `TKJ_Booth_PC_Sesi_${idx + 1}_${Date.now()}.png`);
                exportedCount++;
                await new Promise(r => setTimeout(r, 600));
            }
        }
        showToast(`${exportedCount} foto berhasil diunduh!`, 'success', 2500);
    } catch (err) {
        console.error('Gagal mengunduh semua sesi:', err);
        showToast('Sebagian foto gagal diunduh.', 'error');
    } finally {
        isDownloadingAll = false;
        updateSessionUI();
    }
}

function adjustLayout() {
    const c = document.getElementById('canvas-scaler-container');
    const s = document.getElementById('canvas-scaler');
    if (s && c) {
        const sc = Math.min((c.clientWidth - 20) / STRIP_WIDTH, (c.clientHeight - 20) / STRIP_HEIGHT);
        s.style.transform = `scale(${Math.max(0.1, Math.min(sc, 1))})`;
    }
}
window.addEventListener('resize', adjustLayout);

async function waitForDataChannelDrain(targetConn) {
    const dc = targetConn && targetConn.dataChannel;
    if (!dc) return;
    let tries = 0;
    while (dc.bufferedAmount > 256 * 1024 && tries < 60 && targetConn.open) {
        await new Promise(r => setTimeout(r, 25));
        tries++;
    }
}

async function sendDataUrlInChunks(targetConn, dataUrl, filename, fileIndex, totalFiles) {
    if (!targetConn || !targetConn.open) {
        throw new Error('Koneksi HP terputus saat transfer.');
    }
    const transferId = `${Date.now()}_${fileIndex}_${Math.random().toString(36).slice(2, 7)}`;
    const totalChunks = Math.ceil(dataUrl.length / REMOTE_CHUNK_SIZE);

    targetConn.send({
        type: 'DOWNLOAD_FILE_START',
        transferId,
        filename,
        totalChunks,
        fileIndex,
        totalFiles
    });

    for (let i = 0; i < totalChunks; i++) {
        if (!targetConn.open) throw new Error('Koneksi HP terputus di tengah pengiriman.');
        await waitForDataChannelDrain(targetConn);
        const start = i * REMOTE_CHUNK_SIZE;
        targetConn.send({
            type: 'DOWNLOAD_FILE_CHUNK',
            transferId,
            chunkIndex: i,
            data: dataUrl.slice(start, start + REMOTE_CHUNK_SIZE)
        });
        if (i % 4 === 3) {
            await new Promise(r => setTimeout(r, 12));
        }
    }

    targetConn.send({
        type: 'DOWNLOAD_FILE_END',
        transferId,
        fileIndex,
        totalFiles
    });
}

function clearRemoteOpenTimeout() {
    clearTimeout(remoteOpenTimeoutId);
    remoteOpenTimeoutId = null;
}

function attachIceMonitor(targetConn, statusEl) {
    const pc = targetConn && targetConn.peerConnection;
    if (!pc || pc._tkjIceBound) return;
    pc._tkjIceBound = true;

    const logIceState = () => {
        const state = pc.iceConnectionState;
        console.log('PeerJS ICE state:', state);
        if (conn !== targetConn) return;
        if (state === 'checking' && !targetConn.open) {
            statusEl.textContent = "Menegosiasikan jaringan ke HP...";
        } else if (state === 'failed') {
            clearRemoteOpenTimeout();
            statusEl.textContent = "Jalur data diblokir jaringan/NAT. Coba satu hotspot atau pasang TURN.";
        } else if (state === 'disconnected' && !targetConn.open) {
            statusEl.textContent = "Koneksi jaringan ke HP terputus.";
        }
    };

    pc.addEventListener('iceconnectionstatechange', logIceState);
    logIceState();
}

function openRemoteModal() {
    document.getElementById('remote-modal').classList.remove('hidden');
    const statusEl = document.getElementById('remote-status');

    if (typeof Peer === 'undefined') {
        statusEl.textContent = "PeerJS tidak tersedia (periksa koneksi internet)";
        return;
    }

    if (peer && (peer.destroyed || peer._tkjFatalError)) {
        try { peer.destroy(); } catch (e) {}
        peer = null;
    }

    if (!peer) {
        statusEl.textContent = "Menunggu Koneksi...";
        peer = PEER_OPTIONS ? new Peer(undefined, PEER_OPTIONS) : new Peer();

        peer.on('open', id => {
            const remoteUrlObj = new URL('remote.html', window.location.href);
            remoteUrlObj.search = '';
            remoteUrlObj.hash = '';
            remoteUrlObj.searchParams.set('remoteId', id);
            renderLocalQr(document.getElementById("qrcode"), remoteUrlObj.toString(), 130);
            if (!conn || !conn.open) {
                statusEl.textContent = "Siap dipindai HP.";
            }
        });

        peer.on('error', err => {
            console.error('PeerJS error:', err);
            clearRemoteOpenTimeout();
            statusEl.textContent = "Koneksi Remote Error: " + (err.type || err.message || 'Gagal');
            const fatalTypes = ['network', 'server-error', 'socket-error', 'socket-closed', 'unavailable-id', 'ssl-unavailable'];
            if (fatalTypes.includes(err.type) && peer) {
                peer._tkjFatalError = true;
            }
        });

        peer.on('disconnected', () => {
            statusEl.textContent = "Terputus dari server, mencoba ulang...";
            if (peer && !peer.destroyed) {
                try { peer.reconnect(); } catch (e) { console.warn(e); }
            }
        });

        peer.on('connection', c => {
            if (conn && conn !== c) {
                try { conn.close(); } catch (e) {}
            }
            clearRemoteOpenTimeout();
            conn = c;
            statusEl.textContent = "Sinyal HP masuk, membuka jalur data...";

            attachIceMonitor(c, statusEl);
            setTimeout(() => attachIceMonitor(c, statusEl), 150);

            remoteOpenTimeoutId = setTimeout(() => {
                if (conn === c && !c.open) {
                    statusEl.textContent = "Gagal membuka jalur data ke HP (timeout). Cek jaringan/TURN.";
                }
            }, 12000);

            let initialSynced = false;
            const sendInitialSync = () => {
                if (initialSynced || conn !== c || !c.open) return;
                initialSynced = true;
                clearRemoteOpenTimeout();
                statusEl.textContent = "TERHUBUNG!";
                const fc = savedSessions.filter(s => s !== null).length;
                c.send({ type: 'STATE_CHANGE', state: getActiveStateId() });
                c.send({ type: 'SESSION_COUNT_UPDATE', count: fc });
                c.send({ type: 'MIRROR_STATE', isMirror });
            };

            if (c.open) sendInitialSync();
            c.on('open', sendInitialSync);

            c.on('close', () => {
                if (conn === c) {
                    clearRemoteOpenTimeout();
                    conn = null;
                    statusEl.textContent = "Koneksi HP terputus. Scan ulang jika perlu.";
                }
            });

            c.on('error', err => {
                console.error('Peer connection error:', err);
                if (conn === c) {
                    clearRemoteOpenTimeout();
                    statusEl.textContent = "Error koneksi HP: " + (err.type || err.message || 'Gagal');
                }
            });

            c.on('data', async d => {
                if (d === 'SHOT') {
                    const act = getActiveStateId();
                    if (act === 'state-ready') {
                        resetAndStart();
                        closeRemoteModal();
                        sendActionStatus('SHOT', 'ok', 'Sesi dimulai');
                    } else if (act === 'state-capture') {
                        if (isProcessing) {
                            sendActionStatus('SHOT', 'info', 'Sedang menghitung mundur...');
                        } else {
                            handleShootAction();
                        }
                    }
                } else if (d === 'SWITCH_CAM') {
                    switchCamera();
                } else if (d === 'TOGGLE_MIRROR') {
                    toggleMirror();
                } else if (d === 'PRINT_1') {
                    handlePrintSingleDefault();
                } else if (d === 'DRIVE_UPLOAD') {
                    uploadToDrive();
                } else if (d === 'NEXT_SESSION') {
                    handleNextSession();
                } else if (d === 'RESET') {
                    sendActionStatus('RESET', 'ok', 'PC sedang di-reset...');
                    setTimeout(() => location.reload(), 120);
                } else if (d === 'DOWNLOAD_TO_PHONE') {
                    if (isRemoteTransferring) {
                        sendRemoteMessage({ type: 'ERROR', message: 'Transfer lain sedang berjalan, tunggu sebentar.' });
                        return;
                    }
                    if (!fCanvas) {
                        sendRemoteMessage({ type: 'ERROR', message: 'Editor belum siap' });
                        return;
                    }
                    isRemoteTransferring = true;
                    try {
                        prepareCanvasForExport();
                        const imgData = exportCanvasPng(2, true);
                        if (!imgData) {
                            sendRemoteMessage({ type: 'ERROR', message: 'Ekspor diblokir (pastikan PC berjalan di https:// atau http://localhost)' });
                            return;
                        }
                        await sendDataUrlInChunks(c, imgData, `TKJ_Booth_Remote_Sesi_${currentSlotIndex + 1}_${Date.now()}.png`, 1, 1);
                    } catch (err) {
                        console.error(err);
                        sendRemoteMessage({ type: 'ERROR', message: err.message || 'Gagal mengirim foto ke HP' });
                    } finally {
                        isRemoteTransferring = false;
                    }
                } else if (d === 'DOWNLOAD_ALL_TO_PHONE') {
                    if (isRemoteTransferring) {
                        sendRemoteMessage({ type: 'ERROR', message: 'Transfer lain sedang berjalan, tunggu sebentar.' });
                        return;
                    }
                    if (!fCanvas) {
                        sendRemoteMessage({ type: 'ERROR', message: 'Editor belum siap' });
                        return;
                    }
                    isRemoteTransferring = true;
                    try {
                        flushPendingSave();
                        const indices = savedSessions
                            .map((s, idx) => (s !== null ? idx : -1))
                            .filter(idx => idx !== -1);
                        if (!indices.length) {
                            sendRemoteMessage({ type: 'ERROR', message: 'Belum ada foto tersimpan untuk diunduh' });
                            return;
                        }
                        let sentCount = 0;
                        for (let p = 0; p < indices.length; p++) {
                            const slotIdx = indices[p];
                            const fullDataUrl = await renderSessionExport(slotIdx, 2);
                            if (!fullDataUrl) continue;
                            await sendDataUrlInChunks(
                                c,
                                fullDataUrl,
                                `TKJ_Booth_Remote_Sesi_${slotIdx + 1}_${Date.now()}.png`,
                                p + 1,
                                indices.length
                            );
                            sentCount++;
                            await new Promise(r => setTimeout(r, 250));
                        }
                        if (sentCount === 0) {
                            sendRemoteMessage({ type: 'ERROR', message: 'Ekspor diblokir (pastikan PC berjalan di https:// atau http://localhost)' });
                        } else {
                            sendRemoteMessage({ type: 'DOWNLOAD_ALL_DONE', count: sentCount });
                        }
                    } catch (err) {
                        console.error(err);
                        sendRemoteMessage({ type: 'ERROR', message: err.message || 'Gagal mengirim semua foto ke HP' });
                    } finally {
                        isRemoteTransferring = false;
                    }
                }
            });
        });
    } else if (peer.disconnected && !peer.destroyed) {
        try { peer.reconnect(); } catch (e) {}
    }
}

function closeRemoteModal() {
    document.getElementById('remote-modal').classList.add('hidden');
}

async function uploadToDrive() {
    if (!fCanvas || isUploadingDrive) return;
    isUploadingDrive = true;
    const b = document.getElementById('btn-save-drive');
    b.disabled = true;
    b.textContent = "UPLOADING...";

    prepareCanvasForExport();
    const imgData = exportCanvasPng(2);
    if (!imgData) {
        b.disabled = false;
        b.textContent = "☁️ Drive";
        isUploadingDrive = false;
        sendActionStatus('DRIVE_UPLOAD', 'error', 'Gagal mengekspor gambar untuk Drive');
        return;
    }

    const filename = `tkj_slot_${currentSlotIndex + 1}_${Date.now()}.png`;

    try {
        // Content-Type text/plain menjaga agar tetap simple CORS request di Apps Script
        // namun status HTTP & body response tetap bisa diverifikasi.
        const response = await fetch(GOOGLE_SCRIPT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ image: imgData, filename })
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const rawText = (await response.text()).trim();
        if (rawText.startsWith('<!DOCTYPE') || rawText.startsWith('<html')) {
            throw new Error('Apps Script mengembalikan HTML (periksa izin Web App "Anyone").');
        }
        if (rawText) {
            try {
                const parsed = JSON.parse(rawText);
                if (parsed && (parsed.status === 'error' || parsed.success === false)) {
                    throw new Error(parsed.message || 'Server Drive menolak file.');
                }
            } catch (parseErr) {
                if (parseErr.name !== 'SyntaxError') throw parseErr;
            }
        }

        document.getElementById('success-msg').textContent = `Terkirim ke Drive sebagai ${filename}.`;
        document.getElementById('download-modal').classList.remove('hidden');
        sendActionStatus('DRIVE_UPLOAD', 'ok', 'Foto berhasil dikirim ke Drive');
    } catch (e) {
        console.error('Gagal mengunggah ke Drive:', e);
        const msg = `Gagal upload ke Drive: ${e.message || 'Periksa koneksi internet / CORS Apps Script'}`;
        showToast(msg, 'error', 5000);
        sendActionStatus('DRIVE_UPLOAD', 'error', msg);
    } finally {
        b.disabled = false;
        b.textContent = "☁️ Drive";
        isUploadingDrive = false;
    }
}

function closeDownloadModal() {
    document.getElementById('download-modal').classList.add('hidden');
}

window.addEventListener('keydown', e => {
    const tag = document.activeElement?.tagName;
    if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
        const hasOpenModal = ['remote-modal', 'single-qr-modal', 'download-modal', 'delete-modal']
            .some(id => !document.getElementById(id)?.classList.contains('hidden'));
        if (hasOpenModal) return;
        const a = getActiveStateId();
        if (a === 'state-capture') {
            e.preventDefault();
            handleShootAction();
        } else if (a === 'state-ready') {
            e.preventDefault();
            resetAndStart();
        }
    }
});
