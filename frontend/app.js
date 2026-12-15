/**
 * 建設現場向け「遠隔臨場・リモート指差し・証跡自動保存」Webアプリ
 * フロントエンド メインスクリプト (WebRTC / PeerJS + Canvas指差し + GAS連携)
 */
(() => {
  'use strict';

  const STORAGE_KEY = 'remote_rinjo_settings_v1';
  const THEME_STORAGE_KEY = 'remote_rinjo_theme_v1';
  const POINTER_DURATION_MS = 4000;
  const LAST_POINTER_KEEP_MS = 12000;
  const MAX_CAPTURE_EDGE = 1920;
  const RELAY_CHUNK_SIZE = 32768;

  const DEFAULT_SETTINGS = {
    gasUrl: '',
    apiToken: '',
    empId: '',
    empKey: '',
    includeGasInInvite: false,
    turnUrl: '',
    turnUser: '',
    turnPass: '',
    peerHost: '',
    peerPort: '',
    lastUserName: '',
    lastSiteName: '',
    pointerShape: 'arrow', // 'arrow' | 'circle' | 'pin'
    pointerColor: '#ef4444',
    pointerDurationMs: 4000, // 4000 | 10000 | 0(手動消去まで残す)
  };

  const state = {
    settings: { ...DEFAULT_SETTINGS },
    role: 'host', // 'host' (ルーム作成側) | 'guest' (参加側)
    side: 'field', // 'field' (現場側・外カメラ) | 'office' (会社・監督員側)
    purpose: 'inspection', // 'inspection' (通常の遠隔臨場) | 'patrol' (安全パトロール)
    roomId: '',
    siteName: '',
    userName: '山田太郎',
    peerName: '',
    peerSide: '',
    peer: null,
    mediaCall: null,
    dataConn: null,
    localStream: null,
    remoteStream: null,
    facingMode: 'environment',
    videoDeviceIds: [],
    currentVideoDeviceIndex: 0,
    isMicMuted: false,
    isSpeakerMuted: false,
    audioOutputDevices: [],
    currentAudioOutputIndex: 0,
    mainSource: 'local', // 'local' | 'remote'
    isPointerMode: true,
    isFullscreenUi: false,
    pointers: [],
    lastPointer: null,
    pointerAnimId: null,
    audioCtx: null,
    // 映像回転・横長(16:9)クロップパイプライン
    rotationDeg: 0,
    isLandscapeCrop: true,
    rawLocalVideoTrack: null,
    rotatedVideoTrack: null,
    rotationVideo: null,
    rotationCanvas: null,
    rotationTimerId: null,
    // ホスト経由クラウド保存（ゲスト設定不要リレー）
    peerCanRelaySave: false,
    relayIncoming: {},
    relayPending: {},
    // スナップショット関連
    pendingCapture: null, // { rawCanvas, pointers, targetFeed }
    selectedCategory: '現場確認',
    snapshots: [],
    // 音声文字起こし関連
    recognition: null,
    isSpeechActive: false,
    // マスタ選択肢（現場_DB / 社員_DB）
    masterSites: [],
    masterEmployees: [],
    todayPatrolEmployeeIds: [],
    selectedSitePageId: '',
    selectedEmployeePageId: '',
    personalSiteIds: [],
    isPersonalAuth: false,
    forceShowSiteSelector: false,
    inviteHasSideParam: false,
    showInviteOptions: false,
    roomVisibility: 'site',
    targetEmpId: '',
    targetEmpName: '',
    showAllWaitingRooms: false,
    waitingRoomsTimerId: null,
    activeRooms: [],
    pastRecords: [],
    pastRecordsFilter: 'all',
  };

  // DOM 参照
  const el = {};

  function cacheElements() {
    const ids = [
      'toast-container',
      'lobby-view',
      'call-view',
      'personal-user-badge',
      'personal-user-name',
      'btn-open-past-records',
      'btn-toggle-theme',
      'theme-icon',
      'theme-label',
      'btn-open-settings-lobby',
      'settings-badge-lobby',
      'waiting-rooms-card',
      'btn-toggle-room-scope',
      'btn-refresh-rooms',
      'waiting-rooms-list',
      'waiting-rooms-empty',
      'invite-card',
      'invite-site-label',
      'invite-room-label',
      'invite-user-group',
      'invite-select-user-name',
      'invite-user-name',
      'invite-side-section',
      'invite-side-group',
      'btn-join-invited',
      'btn-toggle-invite-options',
      'btn-cancel-invite',
      'normal-lobby-card',
      'btn-reload-masters',
      'master-status-bar',
      'personal-single-site',
      'personal-single-site-name',
      'btn-change-site',
      'site-name-group',
      'select-site-name',
      'input-site-name',
      'user-name-group',
      'select-user-name',
      'input-user-name',
      'chk-patrol-mode',
      'create-side-group',
      'select-room-visibility',
      'select-target-employee',
      'notify-email-row',
      'chk-notify-email',
      'btn-create-room',
      'join-side-group',
      'input-room-id',
      'btn-join-room',
      'connection-badge',
      'connection-text',
      'topbar-site-name',
      'topbar-room-id',
      'btn-copy-invite',
      'btn-share-invite',
      'btn-open-history',
      'snapshot-count',
      'btn-toggle-fullscreen',
      'btn-open-settings-call',
      'stage-wrapper',
      'main-video',
      'pointer-canvas',
      'main-video-label',
      'fullscreen-floating-bar',
      'btn-fullscreen-capture',
      'btn-exit-fullscreen',
      'btn-clear-pointers',
      'pointer-hint-banner',
      'btn-banner-pointer-settings',
      'pointer-settings-popover',
      'btn-close-pointer-settings',
      'pointer-shape-group',
      'pointer-color-group',
      'pointer-duration-group',
      'more-controls-menu',
      'btn-close-more-menu',
      'btn-landscape-crop',
      'landscape-crop-badge',
      'btn-rotate-video',
      'rotate-angle-badge',
      'btn-open-pointer-settings',
      'btn-menu-fullscreen',
      'btn-menu-settings',
      'waiting-overlay',
      'waiting-room-id',
      'btn-waiting-copy',
      'btn-waiting-share',
      'btn-dismiss-waiting',
      'pip-container',
      'pip-video',
      'pip-label',
      'btn-toggle-pointer',
      'btn-capture',
      'btn-switch-camera',
      'btn-toggle-mic',
      'mic-icon',
      'mic-label',
      'btn-toggle-speaker',
      'speaker-icon',
      'speaker-label',
      'btn-open-minutes',
      'rec-dot',
      'btn-more-controls',
      'btn-end-call',
      'snapshot-modal',
      'snapshot-preview-img',
      'chk-burn-pointer',
      'category-chips',
      'snapshot-comment',
      'snapshot-relay-notice',
      'snapshot-gas-warning',
      'btn-download-local',
      'btn-upload-snapshot',
      'minutes-modal',
      'history-tab-count',
      'btn-toggle-speech',
      'speech-btn-icon',
      'speech-btn-label',
      'speech-status',
      'transcript-textarea',
      'btn-generate-summary',
      'ai-summary-result',
      'ai-summary-text',
      'ai-summary-links',
      'btn-copy-summary',
      'history-empty',
      'history-list',
      'settings-modal',
      'setting-gas-url',
      'setting-api-token',
      'setting-include-gas-in-invite',
      'btn-test-gas',
      'gas-test-result',
      'setting-turn-url',
      'setting-turn-user',
      'setting-turn-pass',
      'setting-peer-host',
      'setting-peer-port',
      'btn-reset-settings',
      'btn-save-settings',
      'past-records-modal',
      'past-records-filter-group',
      'btn-reload-past-records',
      'past-records-list',
    ];
    ids.forEach((id) => {
      el[id] = document.getElementById(id);
    });
  }

  function normalizeGasUrl(url) {
    const s = String(url || '').trim();
    if (!s) return '';
    return s
      .replace(/^https:\/\/script\.google\.com\/a\/macros\/[^/]+\/s\//, 'https://script.google.com/macros/s/')
      .replace(/^https:\/\/script\.google\.com\/a\/[^/]+\/macros\/s\//, 'https://script.google.com/macros/s/');
  }

  function applyTheme(theme) {
    const t = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, t);
    } catch (_) {}
    if (el['theme-icon']) {
      el['theme-icon'].textContent = t === 'light' ? '🌙' : '☀️';
    }
    if (el['theme-label']) {
      el['theme-label'].textContent = t === 'light' ? 'ダーク' : 'ライト';
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', t === 'light' ? '#f1f5f9' : '#0f172a');
    }
  }

  function toggleTheme() {
    const cur = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    applyTheme(cur === 'light' ? 'dark' : 'light');
  }

  function initTheme() {
    let saved = '';
    try {
      saved = localStorage.getItem(THEME_STORAGE_KEY) || '';
    } catch (_) {}
    applyTheme(saved === 'light' ? 'light' : 'dark');
  }

  /* =========================================================
     初期化・設定管理 (localStorage)
  ========================================================== */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        state.settings = { ...DEFAULT_SETTINGS, ...parsed };
        state.settings.gasUrl = normalizeGasUrl(state.settings.gasUrl);
      }
    } catch (err) {
      console.warn('設定読み込みエラー:', err);
      state.settings = { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettingsToStorage() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch (err) {
      console.warn('設定保存エラー:', err);
    }
    updateSettingsBadge();
  }

  function updateSettingsBadge() {
    const missing = !state.settings.gasUrl;
    if (el['settings-badge-lobby']) {
      el['settings-badge-lobby'].classList.toggle('hidden', !missing);
    }
  }

  function getSelectedSide(groupId, fallback = 'field') {
    const group = el[groupId];
    if (!group) return fallback;
    const active = group.querySelector('.side-toggle-btn.is-active');
    const side = active && active.dataset ? active.dataset.side : '';
    return side === 'office' || side === 'field' ? side : fallback;
  }

  function setSelectedSide(groupId, side) {
    const group = el[groupId];
    if (!group) return;
    const target = side === 'office' ? 'office' : 'field';
    group.querySelectorAll('.side-toggle-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.side === target);
    });
  }

  function bindSideToggleGroup(groupId, onChange) {
    const group = el[groupId];
    if (!group) return;
    group.querySelectorAll('.side-toggle-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setSelectedSide(groupId, btn.dataset.side);
        if (typeof onChange === 'function') onChange(btn.dataset.side);
      });
    });
  }

  function applyVisibilityDefaultsForSide(side) {
    const visSelect = el['select-room-visibility'];
    if (!visSelect) return;
    const isField = side === 'field';
    const prevVal = visSelect.value;
    visSelect.innerHTML = '';

    const options = isField
      ? [
          { value: 'person', label: '👤 担当者個人を指定' },
          { value: 'all', label: '🌐 全員に公開' },
          { value: 'private', label: '🔒 一覧に出さない（URLのみ）' },
        ]
      : [
          { value: 'site', label: '🏗️ この現場の担当者' },
          { value: 'person', label: '👤 担当者個人を指定' },
          { value: 'all', label: '🌐 全員に公開' },
          { value: 'private', label: '🔒 一覧に出さない（URLのみ）' },
        ];

    options.forEach((o) => {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      visSelect.appendChild(opt);
    });

    if (isField) {
      visSelect.value = (prevVal === 'all' || prevVal === 'private') ? prevVal : 'person';
    } else {
      visSelect.value = (prevVal === 'person' || prevVal === 'all' || prevVal === 'private') ? prevVal : 'site';
    }
    syncLobbyVisibility();
  }

  function applyTodayPatrolTargetIfChecked() {
    if (!el['chk-patrol-mode'] || !el['chk-patrol-mode'].checked) return;
    const visSelect = el['select-room-visibility'];
    const targetEl = el['select-target-employee'];
    if (!visSelect || !targetEl) return;

    const currentSide = getSelectedSide('create-side-group', 'field');
    const myId = state.selectedEmployeePageId || '';
    const candidates = Array.isArray(state.todayPatrolEmployeeIds) ? state.todayPatrolEmployeeIds : [];
    const pickedId = candidates.find((id) => id && id !== myId) || candidates[0] || '';

    // 現場側の場合は「担当者個人を指定」を自動選択、会社側の場合は現在の選択（この現場の担当者／担当者個人）を尊重
    if (currentSide === 'field') {
      visSelect.value = 'person';
    }

    if (pickedId && state.masterEmployees.some((e) => e.id === pickedId)) {
      targetEl.value = pickedId;
      const opt = targetEl.selectedOptions[0];
      state.targetEmpId = pickedId;
      state.targetEmpName = (opt && opt.dataset && opt.dataset.empName) ? opt.dataset.empName : '';
      if (visSelect.value === 'person') {
        showToast('本日の安全パトロール担当者（' + (state.targetEmpName || '選択済み') + '）を自動選択しました');
      }
    } else if (visSelect.value === 'person') {
      showToast('安全パトロールモードON（本日の予定担当者が未登録のため相手を選択してください）', 'warn');
    }
    syncLobbyVisibility();
  }

  function getSelectedPurpose() {
    return (el['chk-patrol-mode'] && el['chk-patrol-mode'].checked) ? 'patrol' : 'inspection';
  }

  function applyUrlParameters() {
    const params = new URLSearchParams(window.location.search);
    const roomParam = (params.get('room') || '').trim();
    const siteParam = (params.get('site') || '').trim();
    const sideParam = (params.get('side') || '').trim();
    const purposeParam = (params.get('purpose') || '').trim();
    const gasParam = (params.get('gas') || '').trim();
    const empParam = (params.get('emp') || '').trim();
    const keyParam = (params.get('key') || '').trim();

    let updated = false;
    if (gasParam && /^https:\/\/script\.google\.com\/.*\/exec(?:\?|$)/.test(gasParam)) {
      state.settings.gasUrl = normalizeGasUrl(gasParam);
      updated = true;
    }
    if (empParam && keyParam) {
      state.settings.empId = empParam;
      state.settings.empKey = keyParam;
      updated = true;
    }
    if (updated) {
      saveSettingsToStorage();
    }

    if (state.settings.lastUserName) {
      el['input-user-name'].value = state.settings.lastUserName;
      el['invite-user-name'].value = state.settings.lastUserName;
    }
    if (state.settings.lastSiteName) {
      el['input-site-name'].value = state.settings.lastSiteName;
    }

    if (roomParam) {
      el['invite-room-label'].textContent = roomParam;
      el['invite-site-label'].textContent = siteParam || '未指定現場';
      el['input-room-id'].value = roomParam;
      if (siteParam) {
        el['input-site-name'].value = siteParam;
      }
      state.inviteHasSideParam = sideParam === 'field' || sideParam === 'office';
      const inviteSide = state.inviteHasSideParam ? sideParam : 'office';
      state.purpose = purposeParam === 'patrol' ? 'patrol' : 'inspection';
      setSelectedSide('invite-side-group', inviteSide);
      setSelectedSide('join-side-group', inviteSide);
      el['invite-card'].classList.remove('hidden');
      el['normal-lobby-card'].classList.add('hidden');
    } else {
      // スマホは現場側、PCは会社側をデフォルト選択して迷いを減らす
      const isMobileLike = window.innerWidth <= 760 || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const defaultSide = isMobileLike ? 'field' : 'office';
      setSelectedSide('create-side-group', defaultSide);
      setSelectedSide('join-side-group', defaultSide);
      applyVisibilityDefaultsForSide(defaultSide);
    }
    syncLobbyVisibility();

    // Web Share API対応時は共有ボタンを表示
    if (typeof navigator.share === 'function') {
      el['btn-share-invite'].classList.remove('hidden');
      el['btn-waiting-share'].classList.remove('hidden');
    }
  }

  /* =========================================================
     トースト通知・モーダル制御
  ========================================================== */
  function showToast(message, type = 'info') {
    const div = document.createElement('div');
    div.className = 'toast' + (type === 'warn' ? ' toast-warn' : type === 'error' ? ' toast-error' : '');
    div.textContent = message;
    el['toast-container'].appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      div.style.transition = 'opacity 0.25s ease';
      setTimeout(() => div.remove(), 260);
    }, 3400);
  }

  function openModal(modalId) {
    const modal = el[modalId];
    if (modal) modal.classList.remove('hidden');
  }

  function closeModal(modalId) {
    const modal = el[modalId];
    if (modal) modal.classList.add('hidden');
  }

  function setConnectionStatus(mode, text) {
    el['connection-badge'].className = 'status-badge ' + (
      mode === 'connected' ? 'status-connected'
        : mode === 'error' ? 'status-error'
          : 'status-waiting'
    );
    el['connection-text'].textContent = text;
  }

  /* =========================================================
     ランダムルームID生成 & 招待URL作成
  ========================================================== */
  function generateRoomId() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    const part = (len) => {
      let s = '';
      const arr = new Uint32Array(len);
      crypto.getRandomValues(arr);
      for (let i = 0; i < len; i++) {
        s += chars[arr[i] % chars.length];
      }
      return s;
    };
    return 'rinjo-' + part(4) + '-' + part(4);
  }

  function buildInviteUrl() {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('room', state.roomId);
    if (state.siteName) {
      url.searchParams.set('site', state.siteName);
    }
    url.searchParams.set('side', state.side === 'office' ? 'field' : 'office');
    if (state.purpose === 'patrol') {
      url.searchParams.set('purpose', 'patrol');
    }
    if (state.settings.includeGasInInvite && state.settings.gasUrl) {
      url.searchParams.set('gas', state.settings.gasUrl);
    }
    return url.toString();
  }

  async function copyInviteUrl() {
    const inviteUrl = buildInviteUrl();
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast('招待URLをコピーしました。LINEやメールに貼り付けて送ってください。');
    } catch (_) {
      window.prompt('以下の招待URLをコピーして相手に送ってください:', inviteUrl);
    }
  }

  async function shareInviteUrl() {
    const inviteUrl = buildInviteUrl();
    if (typeof navigator.share !== 'function') {
      return copyInviteUrl();
    }
    try {
      await navigator.share({
        title: '遠隔臨場 招待リンク（' + state.siteName + '）',
        text: '現場「' + state.siteName + '」の遠隔臨場ビデオ通話に参加してください。',
        url: inviteUrl,
      });
    } catch (err) {
      if (err && err.name !== 'AbortError') {
        copyInviteUrl();
      }
    }
  }

  /* =========================================================
     カメラ・マイク取得 ＆ 切替
  ========================================================== */
  async function acquireInitialMedia(side) {
    const preferredFacing = side === 'field' ? 'environment' : 'user';
    state.facingMode = preferredFacing;

    // 1. 高画質＋希望カメラで取得試行
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: preferredFacing },
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      await refreshDeviceLists();
      return stream;
    } catch (firstErr) {
      console.warn('高画質カメラ取得失敗、標準設定へフォールバック:', firstErr);
    }

    // 2. 標準ビデオ＋音声
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      await refreshDeviceLists();
      return stream;
    } catch (secondErr) {
      console.warn('標準ビデオ取得失敗、音声のみへフォールバック:', secondErr);
    }

    // 3. カメラ無しPC向け：音声のみ＋ダミー映像トラック
    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const dummyCanvas = document.createElement('canvas');
      dummyCanvas.width = 640;
      dummyCanvas.height = 360;
      const ctx = dummyCanvas.getContext('2d');
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, 640, 360);
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 28px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('カメラ未接続（音声のみ参加）', 320, 188);
      const videoTrack = dummyCanvas.captureStream(1).getVideoTracks()[0];
      audioStream.addTrack(videoTrack);
      showToast('カメラが見つからないため音声のみで参加します。', 'warn');
      return audioStream;
    } catch (thirdErr) {
      throw new Error(
        'カメラ・マイクの許可が必要です。ブラウザの設定でカメラとマイクを許可してから再度お試しください。（詳細: '
        + thirdErr.message + '）'
      );
    }
  }

  async function refreshDeviceLists() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      state.videoDeviceIds = devices
        .filter((d) => d.kind === 'videoinput')
        .map((d) => d.deviceId);
      state.audioOutputDevices = devices.filter((d) => d.kind === 'audiooutput');
    } catch (err) {
      console.warn('デバイス一覧取得エラー:', err);
    }
  }

  async function switchCamera() {
    if (!state.localStream) return;

    const nextFacing = state.facingMode === 'environment' ? 'user' : 'environment';
    const prevDeg = state.rotationDeg;

    // 回転パイプラインを一時停止し、既存カメラトラックを解放（モバイル端末のカメラ占有回避）
    stopRotationPipeline(false);
    if (state.rawLocalVideoTrack) {
      try { state.rawLocalVideoTrack.stop(); } catch (_) {}
      state.rawLocalVideoTrack = null;
    }
    const oldVideoTracks = state.localStream.getVideoTracks();
    oldVideoTracks.forEach((t) => {
      try { t.stop(); } catch (_) {}
      state.localStream.removeTrack(t);
    });

    let newStream = null;
    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { exact: nextFacing },
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
        },
        audio: false,
      });
      state.facingMode = nextFacing;
    } catch (_) {
      await refreshDeviceLists();
      if (state.videoDeviceIds.length > 1) {
        state.currentVideoDeviceIndex = (state.currentVideoDeviceIndex + 1) % state.videoDeviceIds.length;
        const deviceId = state.videoDeviceIds[state.currentVideoDeviceIndex];
        try {
          newStream = await navigator.mediaDevices.getUserMedia({
            video: { deviceId: { exact: deviceId } },
            audio: false,
          });
        } catch (devErr) {
          console.warn('deviceId切替失敗:', devErr);
        }
      }
      if (!newStream) {
        try {
          newStream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: nextFacing } },
            audio: false,
          });
          state.facingMode = nextFacing;
        } catch (fallbackErr) {
          showToast('カメラの切替に失敗しました: ' + fallbackErr.message, 'error');
          return;
        }
      }
    }

    const newVideoTrack = newStream.getVideoTracks()[0];
    state.rawLocalVideoTrack = newVideoTrack;

    if (state.rotationDeg !== 0 || state.isLandscapeCrop) {
      await applyVideoTransform();
    } else {
      await replaceOutgoingVideoTrack(newVideoTrack);
    }

    showToast(state.facingMode === 'environment' ? '外カメラ（現場撮影用）に切り替えました' : '内カメラに切り替えました');
  }

  async function replaceOutgoingVideoTrack(nextTrack) {
    if (!state.localStream || !nextTrack) return;
    state.localStream.getVideoTracks().forEach((t) => {
      if (t !== nextTrack) state.localStream.removeTrack(t);
    });
    if (!state.localStream.getVideoTracks().includes(nextTrack)) {
      state.localStream.addTrack(nextTrack);
    }

    if (state.mediaCall && state.mediaCall.peerConnection) {
      const senders = state.mediaCall.peerConnection.getSenders();
      const videoSender = senders.find((s) => s.track && s.track.kind === 'video')
        || senders.find((s) => !s.track);
      if (videoSender) {
        try {
          await videoSender.replaceTrack(nextTrack);
        } catch (repErr) {
          console.warn('replaceTrackエラー:', repErr);
        }
      }
    }
    bindStreamsToVideos();
  }

  function stopRotationPipeline(restoreRawTrack = false) {
    if (state.rotationTimerId) {
      clearInterval(state.rotationTimerId);
      state.rotationTimerId = null;
    }
    if (state.rotatedVideoTrack) {
      try { state.rotatedVideoTrack.stop(); } catch (_) {}
      state.rotatedVideoTrack = null;
    }
    if (state.rotationVideo) {
      try {
        state.rotationVideo.pause();
        state.rotationVideo.srcObject = null;
      } catch (_) {}
      state.rotationVideo = null;
    }
    state.rotationCanvas = null;

    if (restoreRawTrack && state.rawLocalVideoTrack && state.rawLocalVideoTrack.readyState === 'live') {
      replaceOutgoingVideoTrack(state.rawLocalVideoTrack);
    }
  }

  function syncVideoTransformBadges() {
    if (el['rotate-angle-badge']) {
      el['rotate-angle-badge'].textContent = state.rotationDeg + '°';
    }
    if (el['landscape-crop-badge']) {
      el['landscape-crop-badge'].textContent = state.isLandscapeCrop ? 'ON' : 'OFF';
    }
  }

  async function applyVideoTransform() {
    state.rotationDeg = ((state.rotationDeg % 360) + 360) % 360;
    syncVideoTransformBadges();

    if (!state.rawLocalVideoTrack || state.rawLocalVideoTrack.readyState !== 'live') {
      if (state.rotationDeg !== 0) {
        showToast('カメラ映像が利用できないため映像変換できません。', 'warn');
      }
      return;
    }

    if (state.rotationDeg === 0 && !state.isLandscapeCrop) {
      stopRotationPipeline(true);
      return;
    }

    stopRotationPipeline(false);

    const srcVideo = document.createElement('video');
    srcVideo.muted = true;
    srcVideo.playsInline = true;
    srcVideo.autoplay = true;
    srcVideo.srcObject = new MediaStream([state.rawLocalVideoTrack]);

    try {
      await srcVideo.play();
    } catch (_) {}

    // 映像寸法が確定するまで少し待つ
    for (let i = 0; i < 25; i++) {
      if (srcVideo.videoWidth > 0 && srcVideo.videoHeight > 0) break;
      await new Promise((r) => setTimeout(r, 60));
    }

    const vw = srcVideo.videoWidth || 1280;
    const vh = srcVideo.videoHeight || 720;
    const swap = state.rotationDeg === 90 || state.rotationDeg === 270;
    const rad = (state.rotationDeg * Math.PI) / 180;

    const calcTargetSize = (w, h) => {
      const rotW = swap ? h : w;
      const rotH = swap ? w : h;
      const outW = Math.max(2, rotW & ~1);
      // 縦持ち(rotW < rotH)のとき中央16:9横長に切り出す
      const rawOutH = (state.isLandscapeCrop && rotW < rotH)
        ? Math.round((outW * 9) / 16)
        : rotH;
      const outH = Math.max(2, rawOutH & ~1);
      return { outW, outH };
    };

    const initialSize = calcTargetSize(vw, vh);
    const canvas = document.createElement('canvas');
    canvas.width = initialSize.outW;
    canvas.height = initialSize.outH;
    const ctx = canvas.getContext('2d');

    const drawFrame = () => {
      if (!srcVideo || srcVideo.readyState < 2) return;
      const curW = srcVideo.videoWidth || vw;
      const curH = srcVideo.videoHeight || vh;
      const { outW, outH } = calcTargetSize(curW, curH);
      if (canvas.width !== outW || canvas.height !== outH) {
        canvas.width = outW;
        canvas.height = outH;
      }
      ctx.save();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(srcVideo, -curW / 2, -curH / 2, curW, curH);
      ctx.restore();
    };

    drawFrame();
    const transformedStream = canvas.captureStream(25);
    const transformedTrack = transformedStream.getVideoTracks()[0];

    state.rotationVideo = srcVideo;
    state.rotationCanvas = canvas;
    state.rotatedVideoTrack = transformedTrack;
    state.rotationTimerId = setInterval(drawFrame, 40);

    await replaceOutgoingVideoTrack(transformedTrack);
  }

  async function rotateLocalVideo() {
    state.rotationDeg = (state.rotationDeg + 90) % 360;
    await applyVideoTransform();
    showToast('カメラ映像を ' + state.rotationDeg + '° に回転しました');
  }

  async function toggleLandscapeCrop() {
    state.isLandscapeCrop = !state.isLandscapeCrop;
    await applyVideoTransform();
    showToast(
      state.isLandscapeCrop
        ? '横長(16:9)配信モードを ON にしました（縦持ちのまま横長で送信）'
        : '横長(16:9)配信モードを OFF にしました（カメラ原寸で送信）'
    );
  }

  function toggleMic() {
    if (!state.localStream) return;
    state.isMicMuted = !state.isMicMuted;
    state.localStream.getAudioTracks().forEach((track) => {
      track.enabled = !state.isMicMuted;
    });
    el['btn-toggle-mic'].classList.toggle('is-muted', state.isMicMuted);
    el['btn-toggle-mic'].setAttribute('aria-pressed', String(state.isMicMuted));
    el['mic-icon'].textContent = state.isMicMuted ? '🔇' : '🎤';
    el['mic-label'].textContent = state.isMicMuted ? 'ミュート' : 'マイク';
  }

  async function toggleSpeaker() {
    const remoteVideoEl = state.mainSource === 'remote' ? el['main-video'] : el['pip-video'];

    // setSinkId対応かつ複数出力先がある場合は出力デバイスを切替
    await refreshDeviceLists();
    if (
      remoteVideoEl
      && typeof remoteVideoEl.setSinkId === 'function'
      && state.audioOutputDevices.length > 1
      && !state.isSpeakerMuted
    ) {
      state.currentAudioOutputIndex = (state.currentAudioOutputIndex + 1) % state.audioOutputDevices.length;
      const targetDevice = state.audioOutputDevices[state.currentAudioOutputIndex];
      try {
        await remoteVideoEl.setSinkId(targetDevice.deviceId);
        showToast('音声出力切替: ' + (targetDevice.label || 'スピーカー ' + (state.currentAudioOutputIndex + 1)));
        return;
      } catch (err) {
        console.warn('setSinkId切替失敗:', err);
      }
    }

    // 標準動作：相手音声のミュート切替
    state.isSpeakerMuted = !state.isSpeakerMuted;
    el['btn-toggle-speaker'].classList.toggle('is-muted', state.isSpeakerMuted);
    el['speaker-icon'].textContent = state.isSpeakerMuted ? '🔇' : '🔊';
    el['speaker-label'].textContent = state.isSpeakerMuted ? '音声 OFF' : '音声 ON';
    applyVideoMuteStates();
    showToast(state.isSpeakerMuted ? '相手の音声を消音にしました' : '相手の音声をONにしました');
  }

  /* =========================================================
     映像レイアウト（メイン ⇔ PiP 入替）
  ========================================================== */
  function currentMainFeed() {
    // どちらの立場カメラ映像が現在メインに表示されているか ('field' | 'office')
    const mySide = state.side || 'field';
    const otherSide = mySide === 'field' ? 'office' : 'field';
    return state.mainSource === 'local' ? mySide : otherSide;
  }

  function applyVideoMuteStates() {
    // 自分の映像はハウリング防止のため必ずミュート
    el['main-video'].muted = state.mainSource === 'local' ? true : state.isSpeakerMuted;
    el['pip-video'].muted = state.mainSource === 'local' ? state.isSpeakerMuted : true;
  }

  function bindStreamsToVideos() {
    const mainStream = state.mainSource === 'local' ? state.localStream : state.remoteStream;
    const pipStream = state.mainSource === 'local' ? state.remoteStream : state.localStream;

    if (el['main-video'].srcObject !== mainStream) {
      el['main-video'].srcObject = mainStream || null;
    }
    if (el['pip-video'].srcObject !== pipStream) {
      el['pip-video'].srcObject = pipStream || null;
    }

    applyVideoMuteStates();

    // モバイル自動再生補助
    el['main-video'].play().catch(() => {});
    el['pip-video'].play().catch(() => {});

    const mainFeed = currentMainFeed();
    const mySide = state.side || 'field';
    const peerDisplay = state.peerName || (mySide === 'field' ? '監督員・事務所' : '現場側');
    if (mainFeed === 'field') {
      el['main-video-label'].textContent = mySide === 'field'
        ? '📱 現場カメラ映像（自分・ここに相手の指差しが表示されます）'
        : '📱 現場カメラ映像（' + peerDisplay + '）';
      el['pip-label'].textContent = mySide === 'field' ? peerDisplay : '自分';
    } else {
      el['main-video-label'].textContent = mySide === 'office'
        ? '💻 自分のカメラ映像'
        : '💻 ' + peerDisplay + ' の映像';
      el['pip-label'].textContent = '現場カメラ';
    }

    el['pip-container'].classList.toggle('hidden', !pipStream);
  }

  function swapMainAndPip() {
    if (!state.remoteStream) {
      showToast('相手が参加すると映像の入れ替えができます。', 'warn');
      return;
    }
    state.mainSource = state.mainSource === 'local' ? 'remote' : 'local';
    bindStreamsToVideos();
  }

  /* =========================================================
     PeerJS 接続構築・データチャンネル同期
  ========================================================== */
  function buildPeerOptions() {
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ];
    if (state.settings.turnUrl) {
      const turnConfig = { urls: state.settings.turnUrl };
      if (state.settings.turnUser) turnConfig.username = state.settings.turnUser;
      if (state.settings.turnPass) turnConfig.credential = state.settings.turnPass;
      iceServers.push(turnConfig);
    }

    const opts = {
      debug: 1,
      config: { iceServers },
    };
    if (state.settings.peerHost) {
      opts.host = state.settings.peerHost;
      opts.secure = true;
      if (state.settings.peerPort) {
        opts.port = Number(state.settings.peerPort);
      }
    }
    return opts;
  }

  async function startSession(role, roomId, siteName, userName, side = 'field', purpose = 'inspection') {
    if (typeof window.Peer !== 'function') {
      showToast('通信ライブラリの読み込みに失敗しました。ネットワーク接続を確認してください。', 'error');
      return;
    }

    state.role = role;
    state.side = side === 'office' ? 'office' : 'field';
    state.purpose = purpose === 'patrol' ? 'patrol' : 'inspection';
    state.roomId = roomId;
    state.siteName = siteName || '未指定現場';
    state.userName = userName || '山田太郎';
    state.peerName = '';
    state.peerSide = '';
    state.mainSource = state.side === 'field' ? 'local' : 'remote';
    state.isPointerMode = true;
    state.isFullscreenUi = false;
    state.rotationDeg = 0;
    state.isLandscapeCrop = state.side === 'field';
    state.peerCanRelaySave = false;
    state.relayIncoming = {};
    state.relayPending = {};
    state.snapshots = [];
    state.pointers = [];
    state.lastPointer = null;
    state.selectedCategory = state.purpose === 'patrol' ? '安全パトロール' : '現場確認';
    if (el['category-chips']) {
      el['category-chips'].querySelectorAll('.chip').forEach((chip) => {
        chip.classList.toggle('active', chip.dataset.category === state.selectedCategory);
      });
    }

    // ユーザー名・現場名を次回向けに記憶
    state.settings.lastUserName = state.userName;
    state.settings.lastSiteName = state.siteName;
    saveSettingsToStorage();

    try {
      state.localStream = await acquireInitialMedia(state.side);
      state.rawLocalVideoTrack = state.localStream.getVideoTracks()[0] || null;
      if (state.rawLocalVideoTrack && state.isLandscapeCrop) {
        await applyVideoTransform();
      }
    } catch (mediaErr) {
      showToast(mediaErr.message, 'error');
      return;
    }

    // 画面遷移
    stopWaitingRoomsPolling();
    el['lobby-view'].classList.add('hidden');
    el['call-view'].classList.remove('hidden');
    el['call-view'].classList.remove('is-fullscreen-ui');
    el['fullscreen-floating-bar'].classList.add('hidden');
    syncVideoTransformBadges();
    el['topbar-site-name'].textContent = state.siteName;
    el['topbar-room-id'].textContent = state.roomId;
    el['waiting-room-id'].textContent = state.roomId;
    closeAllPopovers();
    syncPointerSettingsUI();
    updateSnapshotHistoryUI();
    updatePointerModeUI();
    bindStreamsToVideos();
    startPointerRenderLoop();

    if (role === 'host') {
      el['waiting-overlay'].classList.remove('hidden');
      setConnectionStatus('waiting', '相手待機中');
    } else {
      el['waiting-overlay'].classList.add('hidden');
      setConnectionStatus('waiting', '接続中...');
    }

    // PeerJS 初期化
    const peerOptions = buildPeerOptions();
    const myPeerId = role === 'host' ? state.roomId : undefined;
    const peer = myPeerId ? new window.Peer(myPeerId, peerOptions) : new window.Peer(peerOptions);
    state.peer = peer;

    peer.on('open', (id) => {
      console.log('Peer open:', id);
      if (role === 'host') {
        setConnectionStatus('waiting', '相手待機中');
        if (state.roomVisibility === 'private') {
          showToast('ルームを作成しました（非公開：招待URLでのみ参加可能）');
        } else if (state.settings.gasUrl) {
          showToast('ルームを作成しました。待機中リストにも表示されます。');
          const notifyEmail = el['chk-notify-email'] ? el['chk-notify-email'].checked : false;
          postToGas({
            action: 'register_room',
            roomId: state.roomId,
            siteName: state.siteName,
            sitePageId: state.selectedSitePageId,
            hostName: state.userName,
            hostSide: state.side,
            purpose: state.purpose,
            visibility: state.roomVisibility,
            targetEmpId: state.targetEmpId,
            targetEmpName: state.targetEmpName,
            notifyEmail,
            status: 'waiting',
          }).then((res) => {
            if (res && res.emailSentCount > 0) {
              showToast('対象者 ' + res.emailSentCount + '名へ呼び出しメールを送信しました');
            }
            if (res && res.emailWarning) {
              showToast('メール送信スキップ: ' + res.emailWarning, 'warn');
            }
          }).catch((e) => {
            console.warn('ルーム登録エラー:', e.message);
            showToast('待機中リストへの登録に失敗しました: ' + e.message, 'warn');
          });
        } else {
          showToast('ルームを作成しました（GAS未設定のため待機一覧には表示されません。招待URLで参加できます）');
        }
      } else {
        setConnectionStatus('waiting', '現場へ発信中...');
        connectToHost(state.roomId);
      }
    });

    // ホスト側：着信ビデオ通話の応答
    peer.on('call', (incomingCall) => {
      if (state.mediaCall && state.mediaCall.open) {
        state.mediaCall.close();
      }
      state.mediaCall = incomingCall;
      incomingCall.answer(state.localStream);
      attachMediaCallEvents(incomingCall);
    });

    // ホスト側：データチャンネル着信
    peer.on('connection', (incomingConn) => {
      attachDataConnEvents(incomingConn);
    });

    peer.on('disconnected', () => {
      setConnectionStatus('error', '再接続中...');
      if (state.peer && !state.peer.destroyed) {
        state.peer.reconnect();
      }
    });

    peer.on('error', (err) => {
      console.error('Peer error:', err);
      if (err.type === 'peer-unavailable') {
        setConnectionStatus('error', 'ルームが見つかりません');
        showToast('指定されたルーム番号の現場がまだ開いていません。番号を確認してください。', 'error');
      } else if (err.type === 'unavailable-id') {
        setConnectionStatus('error', 'ルーム番号重複');
        showToast('同じルーム番号が使用中です。通話終了して新しく作成してください。', 'error');
      } else {
        setConnectionStatus('error', '通信エラー');
        showToast('通信エラーが発生しました: ' + (err.message || err.type), 'error');
      }
    });
  }

  function connectToHost(hostPeerId) {
    if (!state.peer || !state.localStream) return;

    // データチャンネル接続
    const conn = state.peer.connect(hostPeerId, { reliable: true });
    attachDataConnEvents(conn);

    // ビデオ通話発信
    const call = state.peer.call(hostPeerId, state.localStream);
    state.mediaCall = call;
    attachMediaCallEvents(call);
  }

  function attachMediaCallEvents(call) {
    call.on('stream', (remoteStream) => {
      state.remoteStream = remoteStream;
      el['waiting-overlay'].classList.add('hidden');
      setConnectionStatus('connected', '通話中');
      bindStreamsToVideos();
      showToast('ビデオ通話が接続されました');
      if (state.role === 'host' && state.settings.gasUrl && state.roomId) {
        postToGas({
          action: 'update_room_status',
          roomId: state.roomId,
          status: 'connected',
        }).catch(() => {});
      }
    });

    call.on('close', () => {
      state.remoteStream = null;
      bindStreamsToVideos();
      setConnectionStatus('waiting', '相手が退出しました');
      showToast('相手との通話が切断されました', 'warn');
    });

    call.on('error', (err) => {
      console.error('MediaCall error:', err);
      showToast('映像通話エラー: ' + err.message, 'error');
    });
  }

  function attachDataConnEvents(conn) {
    state.dataConn = conn;

    conn.on('open', () => {
      sendDataMessage({
        type: 'hello',
        userName: state.userName,
        role: state.role,
        side: state.side,
        purpose: state.purpose,
        siteName: state.siteName,
        sitePageId: state.selectedSitePageId,
        canRelaySave: Boolean(state.settings.gasUrl),
      });
    });

    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'hello':
          state.peerName = msg.userName || '相手';
          state.peerSide = msg.side === 'office' || msg.side === 'field' ? msg.side : '';
          if (msg.purpose === 'patrol' && state.purpose !== 'patrol') {
            state.purpose = 'patrol';
            state.selectedCategory = '安全パトロール';
            if (el['category-chips']) {
              el['category-chips'].querySelectorAll('.chip').forEach((chip) => {
                chip.classList.toggle('active', chip.dataset.category === state.selectedCategory);
              });
            }
          }
          state.peerCanRelaySave = Boolean(msg.canRelaySave);
          if (state.role === 'guest' && msg.siteName && state.siteName === '未指定現場') {
            state.siteName = msg.siteName;
            el['topbar-site-name'].textContent = state.siteName;
          }
          if (state.role === 'guest' && msg.sitePageId && !state.selectedSitePageId) {
            state.selectedSitePageId = msg.sitePageId;
          }
          bindStreamsToVideos();
          showToast(state.peerName + ' さんが参加しました');
          break;

        case 'host_capabilities':
          state.peerCanRelaySave = Boolean(msg.canRelaySave);
          break;

        case 'pointer':
          addPointerMarker({
            xRatio: Number(msg.xRatio),
            yRatio: Number(msg.yRatio),
            senderName: String(msg.senderName || '相手'),
            targetFeed: (msg.targetFeed === 'office' || msg.targetFeed === 'guest') ? 'office' : 'field',
            color: msg.color || '#ef4444',
            shape: msg.shape || 'arrow',
            durationMs: typeof msg.durationMs === 'number' ? msg.durationMs : POINTER_DURATION_MS,
            isRemote: true,
          });
          playPointerBeep();
          break;

        case 'pointer_clear':
          clearAllPointers(false);
          break;

        case 'snapshot_saved':
          if (msg.record) {
            state.snapshots.unshift(msg.record);
            updateSnapshotHistoryUI();
            showToast(msg.record.authorName + ' さんが証拠写真を保存しました');
          }
          break;

        case 'transcript_line':
          if (msg.line) {
            appendTranscriptLine(msg.line, false);
          }
          break;

        // ゲストからのクラウド保存リレー（チャンク受信）
        case 'relay_snapshot_start':
          if (msg.reqId) {
            state.relayIncoming[msg.reqId] = {
              meta: msg.meta || {},
              totalChunks: Number(msg.totalChunks) || 0,
              chunks: [],
            };
          }
          break;

        case 'relay_snapshot_chunk':
          if (msg.reqId && state.relayIncoming[msg.reqId]) {
            state.relayIncoming[msg.reqId].chunks[msg.index] = msg.data;
          }
          break;

        case 'relay_snapshot_end':
          if (msg.reqId && state.relayIncoming[msg.reqId]) {
            const job = state.relayIncoming[msg.reqId];
            delete state.relayIncoming[msg.reqId];
            handleHostRelaySnapshot(msg.reqId, job);
          }
          break;

        case 'relay_snapshot_result':
          if (msg.reqId && state.relayPending[msg.reqId]) {
            const pending = state.relayPending[msg.reqId];
            delete state.relayPending[msg.reqId];
            clearTimeout(pending.timer);
            if (msg.ok) {
              pending.resolve(msg);
            } else {
              pending.reject(new Error(msg.error || 'ホスト経由保存に失敗しました。'));
            }
          }
          break;

        case 'relay_summarize_request':
          if (msg.reqId) {
            handleHostRelaySummarize(msg.reqId, msg.payload || {});
          }
          break;

        case 'relay_summarize_result':
          if (msg.reqId && state.relayPending[msg.reqId]) {
            const pending = state.relayPending[msg.reqId];
            delete state.relayPending[msg.reqId];
            clearTimeout(pending.timer);
            if (msg.ok) {
              pending.resolve(msg.result);
            } else {
              pending.reject(new Error(msg.error || 'ホスト経由のAI議事録作成に失敗しました。'));
            }
          }
          break;

        default:
          break;
      }
    });

    conn.on('close', () => {
      if (state.dataConn === conn) {
        state.dataConn = null;
        state.peerCanRelaySave = false;
      }
    });
  }

  function sendDataMessage(payload) {
    if (state.dataConn && state.dataConn.open) {
      try {
        state.dataConn.send(payload);
      } catch (err) {
        console.warn('DataChannel送信失敗:', err);
      }
    }
  }

  function endCall() {
    if (!window.confirm('通話を終了して最初の画面に戻りますか？')) {
      return;
    }
    const prevRoomId = state.roomId;
    const prevRole = state.role;
    cleanupSession();
    if (prevRole === 'host' && prevRoomId && state.settings.gasUrl) {
      postToGas({ action: 'unregister_room', roomId: prevRoomId }).catch(() => {});
    }
    el['call-view'].classList.add('hidden');
    el['lobby-view'].classList.remove('hidden');
    startWaitingRoomsPolling();
    showToast('通話を終了しました');
  }

  function cleanupSession() {
    stopSpeechRecognition();
    stopRotationPipeline(false);
    closeAllPopovers();
    setFullscreenUi(false);

    if (state.pointerAnimId) {
      cancelAnimationFrame(state.pointerAnimId);
      state.pointerAnimId = null;
    }

    Object.keys(state.relayPending).forEach((reqId) => {
      clearTimeout(state.relayPending[reqId].timer);
    });
    state.relayPending = {};
    state.relayIncoming = {};
    state.peerCanRelaySave = false;

    if (state.dataConn) {
      try { state.dataConn.close(); } catch (_) {}
      state.dataConn = null;
    }
    if (state.mediaCall) {
      try { state.mediaCall.close(); } catch (_) {}
      state.mediaCall = null;
    }
    if (state.peer) {
      try { state.peer.destroy(); } catch (_) {}
      state.peer = null;
    }
    if (state.rawLocalVideoTrack) {
      try { state.rawLocalVideoTrack.stop(); } catch (_) {}
      state.rawLocalVideoTrack = null;
    }
    if (state.localStream) {
      state.localStream.getTracks().forEach((t) => t.stop());
      state.localStream = null;
    }
    state.remoteStream = null;
    el['main-video'].srcObject = null;
    el['pip-video'].srcObject = null;
  }

  /* =========================================================
     全画面UI切替 ＆ フローティングメニュー制御
  ========================================================== */
  function setFullscreenUi(enabled) {
    state.isFullscreenUi = Boolean(enabled);
    el['call-view'].classList.toggle('is-fullscreen-ui', state.isFullscreenUi);
    el['fullscreen-floating-bar'].classList.toggle('hidden', !state.isFullscreenUi);
    if (state.isFullscreenUi) {
      closeAllPopovers();
    }
  }

  function closeAllPopovers() {
    if (el['more-controls-menu']) el['more-controls-menu'].classList.add('hidden');
    if (el['pointer-settings-popover']) el['pointer-settings-popover'].classList.add('hidden');
    if (el['btn-more-controls']) el['btn-more-controls'].setAttribute('aria-expanded', 'false');
  }

  function toggleMoreMenu() {
    const isHidden = el['more-controls-menu'].classList.contains('hidden');
    closeAllPopovers();
    if (isHidden) {
      el['more-controls-menu'].classList.remove('hidden');
      el['btn-more-controls'].setAttribute('aria-expanded', 'true');
    }
  }

  function openPointerSettingsPopover() {
    closeAllPopovers();
    syncPointerSettingsUI();
    el['pointer-settings-popover'].classList.remove('hidden');
  }

  function syncPointerSettingsUI() {
    const shape = state.settings.pointerShape || 'arrow';
    const color = state.settings.pointerColor || '#ef4444';
    const dur = Number(state.settings.pointerDurationMs);

    el['pointer-shape-group'].querySelectorAll('.pop-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.shape === shape);
    });
    el['pointer-color-group'].querySelectorAll('.color-swatch').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.color === color);
    });
    el['pointer-duration-group'].querySelectorAll('.pop-chip').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.duration) === dur);
    });
  }

  /* =========================================================
     リモート指差しポインタ（Canvas 精密相対座標同期描画）
  ========================================================== */
  function updatePointerModeUI() {
    el['btn-toggle-pointer'].classList.toggle('is-active', state.isPointerMode);
    el['btn-toggle-pointer'].setAttribute('aria-pressed', String(state.isPointerMode));
    el['stage-wrapper'].classList.toggle('pointer-active', state.isPointerMode);
    el['pointer-canvas'].classList.toggle('pointer-disabled', !state.isPointerMode);
    el['pointer-hint-banner'].classList.toggle('hidden', !state.isPointerMode);
  }

  function togglePointerMode() {
    state.isPointerMode = !state.isPointerMode;
    updatePointerModeUI();
    showToast(state.isPointerMode ? '指差しモードON：画面をタップして指差せます' : '指差しモードOFF');
  }

  /**
   * object-fit: contain の <video> 内で実際に映像が描画されている矩形を算出
   * 縦画面スマホと横画面PCの間でも座標ズレをゼロにする
   */
  function getRenderedVideoRect(videoEl) {
    const cw = videoEl.clientWidth;
    const ch = videoEl.clientHeight;
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;

    if (!cw || !ch || !vw || !vh) {
      return { left: 0, top: 0, width: cw || 1, height: ch || 1 };
    }

    const containerRatio = cw / ch;
    const videoRatio = vw / vh;

    let renderWidth, renderHeight, offsetX, offsetY;
    if (videoRatio > containerRatio) {
      renderWidth = cw;
      renderHeight = cw / videoRatio;
      offsetX = 0;
      offsetY = (ch - renderHeight) / 2;
    } else {
      renderHeight = ch;
      renderWidth = ch * videoRatio;
      offsetX = (cw - renderWidth) / 2;
      offsetY = 0;
    }

    return {
      left: offsetX,
      top: offsetY,
      width: renderWidth,
      height: renderHeight,
    };
  }

  function handleCanvasPointerDown(ev) {
    if (!state.isPointerMode) return;
    const videoEl = el['main-video'];
    if (!videoEl.videoWidth || !videoEl.videoHeight) return;

    const canvasRect = el['pointer-canvas'].getBoundingClientRect();
    const clickX = ev.clientX - canvasRect.left;
    const clickY = ev.clientY - canvasRect.top;

    const vRect = getRenderedVideoRect(videoEl);
    const xRatio = (clickX - vRect.left) / vRect.width;
    const yRatio = (clickY - vRect.top) / vRect.height;

    // 映像外の黒帯タップは無視
    if (xRatio < 0 || xRatio > 1 || yRatio < 0 || yRatio > 1) return;

    const targetFeed = currentMainFeed();
    const color = state.settings.pointerColor || (state.role === 'guest' ? '#ef4444' : '#f97316');
    const shape = state.settings.pointerShape || 'arrow';
    const durationMs = typeof state.settings.pointerDurationMs === 'number'
      ? state.settings.pointerDurationMs
      : POINTER_DURATION_MS;

    const marker = {
      xRatio,
      yRatio,
      senderName: state.userName,
      targetFeed,
      color,
      shape,
      durationMs,
      isRemote: false,
    };

    addPointerMarker(marker);
    playPointerBeep();

    sendDataMessage({
      type: 'pointer',
      xRatio,
      yRatio,
      senderName: state.userName,
      targetFeed,
      color,
      shape,
      durationMs,
    });
  }

  function addPointerMarker(marker) {
    const now = performance.now();
    const item = {
      shape: 'arrow',
      durationMs: POINTER_DURATION_MS,
      ...marker,
      createdAt: now,
    };
    state.pointers.push(item);
    if (state.pointers.length > 10) {
      state.pointers.shift();
    }
    state.lastPointer = item;
    updateClearPointersButton();
  }

  function clearAllPointers(broadcast = true) {
    state.pointers = [];
    state.lastPointer = null;
    updateClearPointersButton();
    if (broadcast) {
      sendDataMessage({ type: 'pointer_clear' });
      showToast('画面のマーカーを消去しました');
    }
  }

  function updateClearPointersButton() {
    if (!el['btn-clear-pointers']) return;
    const hasPersistent = state.pointers.some((p) => Number(p.durationMs) === 0);
    el['btn-clear-pointers'].classList.toggle('hidden', !hasPersistent);
  }

  function drawSinglePointer(ctx, px, py, marker, progress, scale = 1, isPersistent = false) {
    const alpha = isPersistent ? 1 : (progress > 0.8 ? Math.max(0, 1 - (progress - 0.8) / 0.2) : 1);
    const color = marker.color || '#ef4444';
    const shape = marker.shape || 'arrow';
    const pulseRadius = (16 + progress * 36) * scale;

    ctx.save();
    ctx.globalAlpha = alpha;

    // 1. 波紋（パルス円）
    ctx.beginPath();
    ctx.arc(px, py, pulseRadius, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(2, 4 * (1 - progress * 0.6)) * scale;
    ctx.stroke();

    if (shape === 'circle') {
      // 丸囲み（◎）：対象を囲む太いリング＋中心ドット
      ctx.beginPath();
      ctx.arc(px, py, 28 * scale, 0, Math.PI * 2);
      ctx.lineWidth = 8 * scale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(px, py, 28 * scale, 0, Math.PI * 2);
      ctx.lineWidth = 4.5 * scale;
      ctx.strokeStyle = color;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(px, py, 5 * scale, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2 * scale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    } else if (shape === 'pin') {
      // ピン（📍）：対象位置に先端が刺さるドロップ型ピン
      const pinH = 44 * scale;
      const pinR = 16 * scale;
      const headY = py - pinH + pinR;

      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.bezierCurveTo(px - pinR * 1.1, headY + pinR * 0.9, px - pinR, headY - pinR * 0.2, px, headY - pinR);
      ctx.bezierCurveTo(px + pinR, headY - pinR * 0.2, px + pinR * 1.1, headY + pinR * 0.9, px, py);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 3 * scale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(px, headY, 6 * scale, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    } else {
      // 矢印（標準）：ターゲット中心円＋右斜め下からの太矢印
      ctx.beginPath();
      ctx.arc(px, py, 10 * scale, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 3 * scale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      const tipX = px + 6 * scale;
      const tipY = py + 6 * scale;
      const tailX = px + 46 * scale;
      const tailY = py + 46 * scale;

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(tipX, tipY);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 11 * scale;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.lineTo(tipX, tipY);
      ctx.strokeStyle = color;
      ctx.lineWidth = 6 * scale;
      ctx.stroke();

      const headLen = 18 * scale;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX + headLen, tipY + 3 * scale);
      ctx.lineTo(tipX + 3 * scale, tipY + headLen);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2.5 * scale;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }

    // 名前ラベル
    const labelText = (shape === 'pin' ? '📍 ' : shape === 'circle' ? '◎ ' : '👆 ') + (marker.senderName || '指差し');
    ctx.font = 'bold ' + Math.round(14 * scale) + 'px sans-serif';
    const textW = ctx.measureText(labelText).width;
    const padX = 10 * scale;
    const boxW = textW + padX * 2;
    const boxH = 26 * scale;
    const labelOffset = shape === 'pin' ? 76 * scale : 46 * scale;
    const boxX = Math.max(8, Math.min(ctx.canvas.width - boxW - 8, px - boxW / 2));
    const boxY = Math.max(8, py - labelOffset);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    roundRectPath(ctx, boxX, boxY, boxW, boxH, 8 * scale);
    ctx.fill();
    ctx.lineWidth = 2 * scale;
    ctx.strokeStyle = color;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, boxX + padX, boxY + boxH / 2);

    ctx.restore();
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function startPointerRenderLoop() {
    const canvas = el['pointer-canvas'];
    const ctx = canvas.getContext('2d');

    const render = () => {
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw && ch && (canvas.width !== cw || canvas.height !== ch)) {
        canvas.width = cw;
        canvas.height = ch;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const now = performance.now();
      const prevLen = state.pointers.length;
      state.pointers = state.pointers.filter((p) => {
        const dur = Number(p.durationMs);
        if (dur === 0) return true;
        return now - p.createdAt < (dur || POINTER_DURATION_MS);
      });
      if (state.pointers.length !== prevLen) {
        updateClearPointersButton();
      }

      const activeFeed = currentMainFeed();
      const vRect = getRenderedVideoRect(el['main-video']);

      state.pointers.forEach((p) => {
        if (p.targetFeed !== activeFeed) return;
        const dur = Number(p.durationMs);
        const isPersistent = dur === 0;
        const progress = isPersistent
          ? ((now - p.createdAt) % 1600) / 1600
          : Math.min(1, (now - p.createdAt) / (dur || POINTER_DURATION_MS));
        const px = vRect.left + p.xRatio * vRect.width;
        const py = vRect.top + p.yRatio * vRect.height;
        drawSinglePointer(ctx, px, py, p, progress, 1, isPersistent);
      });

      state.pointerAnimId = requestAnimationFrame(render);
    };

    if (state.pointerAnimId) cancelAnimationFrame(state.pointerAnimId);
    state.pointerAnimId = requestAnimationFrame(render);
  }

  function playPointerBeep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!state.audioCtx) state.audioCtx = new AudioCtx();
      if (state.audioCtx.state === 'suspended') {
        state.audioCtx.resume().catch(() => {});
      }
      const osc = state.audioCtx.createOscillator();
      const gain = state.audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, state.audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1180, state.audioCtx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.08, state.audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, state.audioCtx.currentTime + 0.14);
      osc.connect(gain);
      gain.connect(state.audioCtx.destination);
      osc.start();
      osc.stop(state.audioCtx.currentTime + 0.15);
    } catch (_) {
      // 効果音再生不可の環境は無視
    }
  }

  /* =========================================================
     高画質スナップショット撮影 ＆ GASクラウド直送
  ========================================================== */
  function openSnapshotCapture() {
    const videoEl = el['main-video'];
    if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
      showToast('映像がまだ表示されていません。少し待ってから撮影してください。', 'warn');
      return;
    }

    // ネイティブ解像度でオフスクリーンCanvasへ静止画を即フリーズキャプチャ
    let w = videoEl.videoWidth;
    let h = videoEl.videoHeight;
    const longest = Math.max(w, h);
    if (longest > MAX_CAPTURE_EDGE) {
      const ratio = MAX_CAPTURE_EDGE / longest;
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }

    const rawCanvas = document.createElement('canvas');
    rawCanvas.width = w;
    rawCanvas.height = h;
    const rawCtx = rawCanvas.getContext('2d');
    rawCtx.drawImage(videoEl, 0, 0, w, h);

    const activeFeed = currentMainFeed();
    const now = performance.now();
    let capturePointers = state.pointers.filter((p) => p.targetFeed === activeFeed);
    if (
      capturePointers.length === 0
      && state.lastPointer
      && state.lastPointer.targetFeed === activeFeed
      && now - state.lastPointer.createdAt < LAST_POINTER_KEEP_MS
    ) {
      capturePointers = [state.lastPointer];
    }

    state.pendingCapture = {
      rawCanvas,
      pointers: capturePointers,
      targetFeed: activeFeed,
    };

    el['chk-burn-pointer'].checked = capturePointers.length > 0;
    el['chk-burn-pointer'].disabled = capturePointers.length === 0;
    el['snapshot-comment'].value = '';

    const hasDirectGas = Boolean(state.settings.gasUrl);
    const canRelay = !hasDirectGas && canRelayViaHost();
    el['snapshot-relay-notice'].classList.toggle('hidden', !canRelay);
    el['snapshot-gas-warning'].classList.toggle('hidden', hasDirectGas || canRelay);
    el['btn-upload-snapshot'].disabled = !(hasDirectGas || canRelay);

    renderSnapshotPreview();
    openModal('snapshot-modal');
  }

  function canRelayViaHost() {
    return Boolean(state.peerCanRelaySave && state.dataConn && state.dataConn.open);
  }

  function buildFinalSnapshotDataUrl() {
    if (!state.pendingCapture) return '';
    const { rawCanvas, pointers } = state.pendingCapture;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = rawCanvas.width;
    outCanvas.height = rawCanvas.height;
    const ctx = outCanvas.getContext('2d');
    ctx.drawImage(rawCanvas, 0, 0);

    if (el['chk-burn-pointer'].checked && pointers.length > 0) {
      const scale = Math.max(1, outCanvas.width / 800);
      pointers.forEach((p) => {
        const px = p.xRatio * outCanvas.width;
        const py = p.yRatio * outCanvas.height;
        drawSinglePointer(ctx, px, py, p, 0.25, scale, true);
      });
    }

    return outCanvas.toDataURL('image/jpeg', 0.9);
  }

  function renderSnapshotPreview() {
    const dataUrl = buildFinalSnapshotDataUrl();
    if (dataUrl) {
      el['snapshot-preview-img'].src = dataUrl;
    }
  }

  function downloadSnapshotLocal() {
    const dataUrl = buildFinalSnapshotDataUrl();
    if (!dataUrl) return;
    const a = document.createElement('a');
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    a.href = dataUrl;
    a.download = 'rinjo_' + ts + '.jpg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('証拠写真を端末にダウンロードしました');
  }

  async function relaySnapshotViaHost(meta, dataUrl) {
    if (!canRelayViaHost()) {
      throw new Error('ホスト端末との接続が切れているため経由保存できません。');
    }

    const reqId = 'snap_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const totalChunks = Math.ceil(dataUrl.length / RELAY_CHUNK_SIZE);

    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        delete state.relayPending[reqId];
        reject(new Error('ホスト経由の保存がタイムアウトしました。再度お試しください。'));
      }, 45000);
      state.relayPending[reqId] = { resolve, reject, timer };
    });

    sendDataMessage({
      type: 'relay_snapshot_start',
      reqId,
      totalChunks,
      meta,
    });

    for (let i = 0; i < totalChunks; i++) {
      sendDataMessage({
        type: 'relay_snapshot_chunk',
        reqId,
        index: i,
        data: dataUrl.slice(i * RELAY_CHUNK_SIZE, (i + 1) * RELAY_CHUNK_SIZE),
      });
      if (i % 6 === 5) {
        await new Promise((r) => setTimeout(r, 10));
      }
    }

    sendDataMessage({
      type: 'relay_snapshot_end',
      reqId,
    });

    return promise;
  }

  async function handleHostRelaySnapshot(reqId, job) {
    if (!state.settings.gasUrl) {
      sendDataMessage({
        type: 'relay_snapshot_result',
        reqId,
        ok: false,
        error: 'ホスト端末にGAS保存先URLが設定されていません。',
      });
      return;
    }

    try {
      const imageBase64 = job.chunks.join('');
      const meta = job.meta || {};
      const res = await postToGas({
        action: 'save_snapshot',
        roomId: meta.roomId || state.roomId,
        siteName: meta.siteName || state.siteName,
        sitePageId: meta.sitePageId || state.selectedSitePageId,
        authorName: meta.authorName || state.peerName || 'ゲスト',
        authorRole: meta.authorRole || '監督員・事務所',
        employeePageId: meta.employeePageId || '',
        category: meta.category || '現場確認',
        comment: meta.comment || '',
        hasPointer: Boolean(meta.hasPointer),
        imageBase64,
      });

      const record = {
        timestamp: res.timestamp || new Date().toLocaleString('ja-JP'),
        authorName: meta.authorName || state.peerName || 'ゲスト',
        category: meta.category || '現場確認',
        comment: meta.comment || '',
        fileName: res.fileName || '',
        fileUrl: res.fileUrl || '',
        notionPageUrl: res.notionPageUrl || '',
        thumbUrl: '',
      };

      state.snapshots.unshift({ ...record, thumbUrl: imageBase64 });
      updateSnapshotHistoryUI();
      showToast(record.authorName + ' さんの証拠写真を代理保存しました！');

      sendDataMessage({
        type: 'relay_snapshot_result',
        reqId,
        ok: true,
        record,
        warnings: res.warnings || [],
      });
    } catch (err) {
      sendDataMessage({
        type: 'relay_snapshot_result',
        reqId,
        ok: false,
        error: err.message,
      });
    }
  }

  async function uploadSnapshotToGas() {
    const hasDirectGas = Boolean(state.settings.gasUrl);
    const useRelay = !hasDirectGas && canRelayViaHost();

    if (!hasDirectGas && !useRelay) {
      showToast('先に「⚙️ 保存先設定」でGAS WebアプリURLを設定してください。', 'warn');
      return;
    }

    const dataUrl = buildFinalSnapshotDataUrl();
    if (!dataUrl) return;

    const btn = el['btn-upload-snapshot'];
    const prevHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = useRelay
      ? '<span>⏳</span><span>ホスト経由で保存中...</span>'
      : '<span>⏳</span><span>保存中...</span>';

    const meta = {
      roomId: state.roomId,
      siteName: state.siteName,
      sitePageId: state.selectedSitePageId,
      authorName: state.userName,
      authorRole: state.role === 'host' ? '現場側' : '監督員・事務所',
      employeePageId: state.selectedEmployeePageId,
      category: state.selectedCategory,
      comment: el['snapshot-comment'].value.trim(),
      hasPointer: el['chk-burn-pointer'].checked && state.pendingCapture.pointers.length > 0,
    };

    try {
      let record;
      let warnings = [];

      if (useRelay) {
        const relayRes = await relaySnapshotViaHost(meta, dataUrl);
        record = { ...relayRes.record, thumbUrl: dataUrl };
        warnings = relayRes.warnings || [];
      } else {
        const res = await postToGas({
          action: 'save_snapshot',
          ...meta,
          imageBase64: dataUrl,
        });
        record = {
          timestamp: res.timestamp || new Date().toLocaleString('ja-JP'),
          authorName: state.userName,
          category: state.selectedCategory,
          comment: meta.comment,
          fileName: res.fileName || '',
          fileUrl: res.fileUrl || '',
          notionPageUrl: res.notionPageUrl || '',
          thumbUrl: dataUrl,
        };
        warnings = res.warnings || [];

        // 相手側にも保存通知を送信（サムネイルは軽量化のため省略しURLのみ共有）
        sendDataMessage({
          type: 'snapshot_saved',
          record: { ...record, thumbUrl: '' },
        });
      }

      state.snapshots.unshift(record);
      updateSnapshotHistoryUI();

      closeModal('snapshot-modal');
      showToast('Google Drive・記録に証拠写真を保存しました！');
      if (Array.isArray(warnings) && warnings.length > 0) {
        showToast(warnings.join(' / '), 'warn');
      }
    } catch (err) {
      showToast('保存に失敗しました: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = prevHtml;
    }
  }

  function updateSnapshotHistoryUI() {
    const count = state.snapshots.length;
    el['snapshot-count'].textContent = String(count);
    el['history-tab-count'].textContent = String(count);
    el['history-empty'].classList.toggle('hidden', count > 0);

    const list = el['history-list'];
    list.innerHTML = '';

    state.snapshots.forEach((item) => {
      const li = document.createElement('li');
      li.className = 'history-item';

      if (item.thumbUrl) {
        const img = document.createElement('img');
        img.className = 'history-thumb';
        img.src = item.thumbUrl;
        img.alt = item.category;
        li.appendChild(img);
      }

      const info = document.createElement('div');
      info.className = 'history-info';

      const head = document.createElement('div');
      head.className = 'history-head';
      const tag = document.createElement('span');
      tag.className = 'history-tag';
      tag.textContent = item.category || '現場確認';
      const meta = document.createElement('span');
      meta.textContent = (item.timestamp || '') + ' / ' + (item.authorName || '');
      head.appendChild(tag);
      head.appendChild(meta);
      info.appendChild(head);

      if (item.comment) {
        const comment = document.createElement('div');
        comment.className = 'history-comment';
        comment.textContent = item.comment;
        info.appendChild(comment);
      }

      const links = document.createElement('div');
      links.className = 'history-links';
      if (item.fileUrl) {
        const aDrive = document.createElement('a');
        aDrive.href = item.fileUrl;
        aDrive.target = '_blank';
        aDrive.rel = 'noopener noreferrer';
        aDrive.textContent = '📁 Google Driveで写真を見る';
        links.appendChild(aDrive);
      }
      if (item.notionPageUrl) {
        const aNotion = document.createElement('a');
        aNotion.href = item.notionPageUrl;
        aNotion.target = '_blank';
        aNotion.rel = 'noopener noreferrer';
        aNotion.textContent = '📘 Notion記録を開く';
        links.appendChild(aNotion);
      }
      info.appendChild(links);

      li.appendChild(info);
      list.appendChild(li);
    });
  }

  /* =========================================================
     拡張枠：Web Speech API 音声文字起こし ＆ Gemini AI議事録
  ========================================================== */
  function toggleSpeechRecognition() {
    if (state.isSpeechActive) {
      stopSpeechRecognition();
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      showToast('このブラウザは音声自動文字起こしに非対応です。下の欄へ手動メモを入力できます。', 'warn');
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'ja-JP';
    recognition.continuous = true;
    recognition.interimResults = false;

    recognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          const text = event.results[i][0].transcript.trim();
          if (!text) continue;
          const timeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
          const line = '[' + timeStr + '] ' + state.userName + ': ' + text;
          appendTranscriptLine(line, true);
        }
      }
    };

    recognition.onerror = (ev) => {
      console.warn('SpeechRecognition error:', ev.error);
      if (ev.error === 'not-allowed') {
        stopSpeechRecognition();
        showToast('音声認識のマイク権限が許可されていません。', 'error');
      }
    };

    recognition.onend = () => {
      // 録音中フラグが立っていれば自動再開（Chromeの無音タイムアウト対策）
      if (state.isSpeechActive && state.recognition) {
        try {
          state.recognition.start();
        } catch (_) {}
      }
    };

    try {
      recognition.start();
      state.recognition = recognition;
      state.isSpeechActive = true;
      updateSpeechUI();
      showToast('音声文字起こしを開始しました');
    } catch (err) {
      showToast('音声認識の開始に失敗しました: ' + err.message, 'error');
    }
  }

  function stopSpeechRecognition() {
    state.isSpeechActive = false;
    if (state.recognition) {
      try { state.recognition.onend = null; } catch (_) {}
      try { state.recognition.stop(); } catch (_) {}
      state.recognition = null;
    }
    updateSpeechUI();
  }

  function updateSpeechUI() {
    el['rec-dot'].classList.toggle('hidden', !state.isSpeechActive);
    el['btn-open-minutes'].classList.toggle('is-recording', state.isSpeechActive);
    el['speech-btn-icon'].textContent = state.isSpeechActive ? '⏹️' : '🎙️';
    el['speech-btn-label'].textContent = state.isSpeechActive ? '音声文字起こしを停止' : '音声文字起こしを開始';
    el['speech-status'].textContent = state.isSpeechActive ? '● 文字起こし中...' : '停止中';
    el['speech-status'].classList.toggle('is-recording', state.isSpeechActive);
  }

  function appendTranscriptLine(line, broadcast) {
    const area = el['transcript-textarea'];
    area.value = area.value ? (area.value + '\n' + line) : line;
    area.scrollTop = area.scrollHeight;
    if (broadcast) {
      sendDataMessage({ type: 'transcript_line', line });
    }
  }

  async function relaySummarizeViaHost(payload) {
    const reqId = 'sum_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        delete state.relayPending[reqId];
        reject(new Error('ホスト経由のAI議事録作成がタイムアウトしました。'));
      }, 60000);
      state.relayPending[reqId] = { resolve, reject, timer };
    });
    sendDataMessage({
      type: 'relay_summarize_request',
      reqId,
      payload,
    });
    return promise;
  }

  async function handleHostRelaySummarize(reqId, payload) {
    if (!state.settings.gasUrl) {
      sendDataMessage({
        type: 'relay_summarize_result',
        reqId,
        ok: false,
        error: 'ホスト端末にGAS保存先URLが設定されていません。',
      });
      return;
    }
    try {
      const res = await postToGas({
        action: 'summarize_meeting',
        ...payload,
        sitePageId: payload.sitePageId || state.selectedSitePageId,
      });
      sendDataMessage({
        type: 'relay_summarize_result',
        reqId,
        ok: true,
        result: res,
      });
    } catch (err) {
      sendDataMessage({
        type: 'relay_summarize_result',
        reqId,
        ok: false,
        error: err.message,
      });
    }
  }

  async function generateAiSummary() {
    const hasDirectGas = Boolean(state.settings.gasUrl);
    const useRelay = !hasDirectGas && canRelayViaHost();
    if (!hasDirectGas && !useRelay) {
      showToast('先に「⚙️ 保存先設定」でGAS WebアプリURLを設定してください。', 'warn');
      return;
    }

    const transcript = el['transcript-textarea'].value.trim();
    if (!transcript && state.snapshots.length === 0) {
      showToast('音声メモまたは撮影記録がありません。メモを入力してから実行してください。', 'warn');
      return;
    }

    const btn = el['btn-generate-summary'];
    const prevHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span>⏳</span><span>AI議事録を作成・保存中...</span>';

    try {
      const participants = [state.userName, state.peerName].filter(Boolean).join(' / ');
      const snapshotMeta = state.snapshots.map((s) => ({
        timestamp: s.timestamp,
        category: s.category,
        authorName: s.authorName,
        comment: s.comment,
        fileUrl: s.fileUrl,
      }));

      const payload = {
        roomId: state.roomId,
        siteName: state.siteName,
        sitePageId: state.selectedSitePageId,
        participants,
        purpose: state.purpose,
        transcript,
        snapshots: snapshotMeta,
      };

      const res = useRelay
        ? await relaySummarizeViaHost(payload)
        : await postToGas({ action: 'summarize_meeting', ...payload });

      el['ai-summary-text'].textContent = res.summary || '';
      el['ai-summary-links'].innerHTML = '';
      if (res.notionPageUrl) {
        const a = document.createElement('a');
        a.href = res.notionPageUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = '📘 Notionに保存された議事録を開く';
        el['ai-summary-links'].appendChild(a);
      }
      el['ai-summary-result'].classList.remove('hidden');
      showToast('AI議事録を作成・保存しました！');
      if (Array.isArray(res.warnings) && res.warnings.length > 0) {
        showToast(res.warnings.join(' / '), 'warn');
      }
    } catch (err) {
      showToast('AI議事録の作成に失敗しました: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = prevHtml;
    }
  }

  /* =========================================================
     GAS API 通信（CORSプリフライト回避のため text/plain 送信）
  ========================================================== */
  async function postToGas(payload, overrideGasUrl, overrideToken) {
    const gasUrl = normalizeGasUrl(overrideGasUrl !== undefined ? overrideGasUrl : state.settings.gasUrl);
    const apiToken = (overrideToken !== undefined ? overrideToken : state.settings.apiToken).trim();

    if (!gasUrl) {
      throw new Error('GAS WebアプリURLが設定されていません。');
    }

    const body = JSON.stringify({
      ...payload,
      token: apiToken,
      empId: state.settings.empId || '',
      empKey: state.settings.empKey || '',
    });

    const response = await fetch(gasUrl, {
      method: 'POST',
      mode: 'cors',
      redirect: 'follow',
      headers: {
        // application/json だと CORS preflight (OPTIONS) が飛び GAS でエラーになるため text/plain を使用
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body,
    });

    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (_) {
      throw new Error('GASからの応答がJSON形式ではありません。デプロイ設定（アクセスできるユーザー: 全員）を確認してください。');
    }

    if (!json.ok) {
      throw new Error(json.error || 'GAS処理でエラーが返却されました。');
    }
    return json;
  }

  /* =========================================================
     設定モーダル操作
  ========================================================== */
  function openSettingsModal() {
    el['setting-gas-url'].value = state.settings.gasUrl;
    el['setting-api-token'].value = state.settings.apiToken;
    el['setting-include-gas-in-invite'].checked = Boolean(state.settings.includeGasInInvite);
    el['setting-turn-url'].value = state.settings.turnUrl;
    el['setting-turn-user'].value = state.settings.turnUser;
    el['setting-turn-pass'].value = state.settings.turnPass;
    el['setting-peer-host'].value = state.settings.peerHost;
    el['setting-peer-port'].value = state.settings.peerPort;
    el['gas-test-result'].classList.add('hidden');
    openModal('settings-modal');
  }

  function saveSettingsFromModal() {
    const normalizedGasUrl = normalizeGasUrl(el['setting-gas-url'].value);
    el['setting-gas-url'].value = normalizedGasUrl;
    state.settings.gasUrl = normalizedGasUrl;
    state.settings.apiToken = el['setting-api-token'].value.trim();
    state.settings.includeGasInInvite = el['setting-include-gas-in-invite'].checked;
    state.settings.turnUrl = el['setting-turn-url'].value.trim();
    state.settings.turnUser = el['setting-turn-user'].value.trim();
    state.settings.turnPass = el['setting-turn-pass'].value.trim();
    state.settings.peerHost = el['setting-peer-host'].value.trim();
    state.settings.peerPort = el['setting-peer-port'].value.trim();

    saveSettingsToStorage();
    closeModal('settings-modal');
    showToast('設定を保存しました');
    sendDataMessage({
      type: 'host_capabilities',
      canRelaySave: Boolean(state.settings.gasUrl),
    });
    loadMasterOptions(false);
    startWaitingRoomsPolling();
  }

  function resetSettings() {
    if (!window.confirm('この端末に保存されたGAS URLや接続設定をすべて初期化しますか？')) return;
    state.settings = { ...DEFAULT_SETTINGS };
    saveSettingsToStorage();
    openSettingsModal();
    showToast('設定を初期化しました', 'warn');
  }

  async function testGasConnection() {
    const gasUrl = normalizeGasUrl(el['setting-gas-url'].value);
    el['setting-gas-url'].value = gasUrl;
    const apiToken = el['setting-api-token'].value.trim();
    const box = el['gas-test-result'];

    if (!gasUrl) {
      box.className = 'test-result ng';
      box.textContent = 'GAS WebアプリURLを入力してください。';
      box.classList.remove('hidden');
      return;
    }

    el['btn-test-gas'].disabled = true;
    box.className = 'test-result';
    box.textContent = '接続テスト中...';
    box.classList.remove('hidden');

    try {
      const res = await postToGas({ action: 'test_connection' }, gasUrl, apiToken);
      const c = res.checks || {};
      const lines = [
        res.message || '接続成功',
        '・Google Drive : ' + (c.drive ? c.drive.message : '-'),
        '・スプレッドシート: ' + (c.spreadsheet ? c.spreadsheet.message : '-'),
        '・Notion       : ' + (c.notion ? c.notion.message : '-'),
        '・Gemini AI    : ' + (c.gemini ? c.gemini.message : '-'),
      ];
      box.className = 'test-result ' + (res.ok ? 'ok' : 'ng');
      box.textContent = lines.join('\n');
    } catch (err) {
      box.className = 'test-result ng';
      box.textContent = '接続失敗: ' + err.message;
    } finally {
      el['btn-test-gas'].disabled = false;
    }
  }

  /* =========================================================
     現場_DB / 社員_DB 選択肢の読み込み
  ========================================================== */
  async function loadMasterOptions(showFeedback = false) {
    const statusBar = el['master-status-bar'];
    const reloadBtn = el['btn-reload-masters'];

    if (!state.settings.gasUrl) {
      reloadBtn.classList.add('hidden');
      statusBar.classList.add('hidden');
      el['select-site-name'].classList.add('hidden');
      el['select-user-name'].classList.add('hidden');
      el['invite-select-user-name'].classList.add('hidden');
      return;
    }

    reloadBtn.classList.remove('hidden');
    reloadBtn.disabled = true;

    try {
      const res = await postToGas({ action: 'get_master_options' });
      state.masterSites = Array.isArray(res.sites) ? res.sites : [];
      state.masterEmployees = Array.isArray(res.employees) ? res.employees : [];
      state.todayPatrolEmployeeIds = Array.isArray(res.todayPatrolEmployeeIds) ? res.todayPatrolEmployeeIds : [];

      renderSiteMasterSelect();
      renderEmployeeMasterSelects();
      applyTodayPatrolTargetIfChecked();

      if (state.masterSites.length > 0 || state.masterEmployees.length > 0) {
        // 正常連携時は画面をシンプルに保つためステータスバーは非表示
        statusBar.classList.add('hidden');
        if (showFeedback) showToast('現場・社員リストを更新しました');
      } else {
        statusBar.className = 'master-status-bar is-warn';
        statusBar.textContent =
          '現場_DB・社員_DBの選択肢が0件です（このまま直接入力も可能です）。';
        statusBar.classList.remove('hidden');
      }

      if (Array.isArray(res.warnings) && res.warnings.length > 0) {
        statusBar.className = 'master-status-bar is-warn';
        statusBar.textContent = res.warnings.join(' / ');
        statusBar.classList.remove('hidden');
      }
      syncLobbyVisibility();
    } catch (err) {
      statusBar.className = 'master-status-bar is-warn';
      statusBar.textContent = '選択肢の取得に失敗しました（直接入力は利用可能）: ' + err.message;
      statusBar.classList.remove('hidden');
      if (showFeedback) showToast('リスト取得失敗: ' + err.message, 'warn');
    } finally {
      reloadBtn.disabled = false;
    }
  }

  function renderSiteMasterSelect() {
    const select = el['select-site-name'];
    select.innerHTML = '';

    if (state.masterSites.length === 0) {
      select.classList.add('hidden');
      return;
    }

    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = '-- 現場を選択（現場_DB：' + state.masterSites.length + '件） --';
    select.appendChild(defaultOpt);

    // 担当現場を先頭優先に並び替え
    const personalSet = new Set(state.personalSiteIds || []);
    const sortedSites = [...state.masterSites].sort((a, b) => {
      const aMine = personalSet.has(a.id);
      const bMine = personalSet.has(b.id);
      if (aMine !== bMine) return aMine ? -1 : 1;
      if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
      return a.name.localeCompare(b.name, 'ja');
    });

    sortedSites.forEach((site) => {
      const opt = document.createElement('option');
      opt.value = site.id;
      const prefix = personalSet.has(site.id) ? '★担当 ' : (site.isMain ? '★ ' : '');
      const suffix = site.shortName && site.shortName !== site.name ? '（' + site.shortName + '）' : '';
      opt.textContent = prefix + site.name + suffix;
      opt.dataset.siteName = site.name;
      select.appendChild(opt);
    });

    const manualOpt = document.createElement('option');
    manualOpt.value = '__MANUAL__';
    manualOpt.textContent = '✏️ 直接入力する（リスト外・仮設現場など）';
    select.appendChild(manualOpt);

    // 現在の入力値と一致する現場があれば自動選択（無ければ担当現場の先頭を自動選択）
    const curName = el['input-site-name'].value.trim();
    const matched = state.masterSites.find((s) => s.name === curName || s.shortName === curName);
    const personalMatches = sortedSites.filter((s) => personalSet.has(s.id));
    if (matched && (personalMatches.length === 0 || personalSet.has(matched.id) || state.forceShowSiteSelector)) {
      select.value = matched.id;
      state.selectedSitePageId = matched.id;
    } else if (personalMatches.length > 0) {
      select.value = personalMatches[0].id;
      el['input-site-name'].value = personalMatches[0].name;
      state.selectedSitePageId = personalMatches[0].id;
    }

    select.classList.remove('hidden');
    syncLobbyVisibility();
  }

  function renderEmployeeMasterSelects() {
    const targets = [
      { selectEl: el['select-user-name'], inputEl: el['input-user-name'] },
      { selectEl: el['invite-select-user-name'], inputEl: el['invite-user-name'] },
    ];

    targets.forEach(({ selectEl, inputEl }) => {
      selectEl.innerHTML = '';
      if (state.masterEmployees.length === 0) {
        selectEl.classList.add('hidden');
        return;
      }

      const defaultOpt = document.createElement('option');
      defaultOpt.value = '';
      defaultOpt.textContent = '-- 担当者を選択（社員_DB：' + state.masterEmployees.length + '名） --';
      selectEl.appendChild(defaultOpt);

      state.masterEmployees.forEach((emp) => {
        const opt = document.createElement('option');
        opt.value = emp.id;
        opt.textContent = emp.role ? emp.name + '（' + emp.role + '）' : emp.name;
        opt.dataset.empName = emp.name;
        selectEl.appendChild(opt);
      });

      const manualOpt = document.createElement('option');
      manualOpt.value = '__MANUAL__';
      manualOpt.textContent = '✏️ 直接入力する（社外・協力業者・発注者など）';
      selectEl.appendChild(manualOpt);

      const curName = inputEl.value.trim();
      const matched = state.masterEmployees.find((e) => e.name === curName);
      if (matched) {
        selectEl.value = matched.id;
        state.selectedEmployeePageId = matched.id;
      }

      selectEl.classList.remove('hidden');
    });

    // 待機表示の個人指定先リストも更新
    const targetEmpEl = el['select-target-employee'];
    if (targetEmpEl) {
      const prevTarget = targetEmpEl.value;
      targetEmpEl.innerHTML = '';
      const defOpt = document.createElement('option');
      defOpt.value = '';
      defOpt.textContent = '-- 通知先の相手（社員）を選択 --';
      targetEmpEl.appendChild(defOpt);
      state.masterEmployees.forEach((emp) => {
        const opt = document.createElement('option');
        opt.value = emp.id;
        opt.textContent = emp.role ? emp.name + '（' + emp.role + '）' : emp.name;
        opt.dataset.empName = emp.name;
        targetEmpEl.appendChild(opt);
      });
      if (prevTarget && state.masterEmployees.some((e) => e.id === prevTarget)) {
        targetEmpEl.value = prevTarget;
      }
    }

    syncLobbyVisibility();
  }

  /**
   * 個人専用URL認証状態・担当現場数・プルダウン有無に応じてロビー画面を極力シンプルに整理
   */
  function syncLobbyVisibility() {
    document.body.classList.toggle('is-personal-auth', state.isPersonalAuth);

    // 1. 担当者欄：個人専用URL認証済みなら自動設定済みのため非表示
    if (state.isPersonalAuth) {
      el['user-name-group'].classList.add('hidden');
    } else {
      el['user-name-group'].classList.remove('hidden');
      const hasEmpSelect = state.masterEmployees.length > 0;
      const isManualEmp = el['select-user-name'].value === '__MANUAL__';
      el['input-user-name'].classList.toggle('hidden', hasEmpSelect && !isManualEmp);
    }

    // 2. 現場欄：個人認証かつ担当現場が1件のみの場合は1行固定バナー表示（変更ボタンで切替可）
    const personalSet = new Set(state.personalSiteIds || []);
    const mySites = state.masterSites.filter((s) => personalSet.has(s.id));
    if (state.isPersonalAuth && mySites.length === 1 && !state.forceShowSiteSelector) {
      const onlySite = mySites[0];
      el['personal-single-site-name'].textContent = onlySite.name;
      el['input-site-name'].value = onlySite.name;
      el['select-site-name'].value = onlySite.id;
      state.selectedSitePageId = onlySite.id;
      el['personal-single-site'].classList.remove('hidden');
      el['site-name-group'].classList.add('hidden');
    } else {
      el['personal-single-site'].classList.add('hidden');
      el['site-name-group'].classList.remove('hidden');
      const hasSiteSelect = state.masterSites.length > 0;
      const isManualSite = el['select-site-name'].value === '__MANUAL__';
      el['input-site-name'].classList.toggle('hidden', hasSiteSelect && !isManualSite);
    }

    // 3. 招待カード：個人認証済みなら名前欄（＆side指定時は立場欄も）を畳んでワンタップ参加化
    if (state.isPersonalAuth && !state.showInviteOptions) {
      el['invite-user-group'].classList.add('hidden');
      el['invite-side-section'].classList.toggle('hidden', state.inviteHasSideParam);
      el['btn-toggle-invite-options'].classList.remove('hidden');
    } else {
      el['invite-user-group'].classList.remove('hidden');
      el['invite-side-section'].classList.remove('hidden');
      el['btn-toggle-invite-options'].classList.add('hidden');
      const hasInviteEmpSelect = state.masterEmployees.length > 0;
      const isManualInviteEmp = el['invite-select-user-name'].value === '__MANUAL__';
      el['invite-user-name'].classList.toggle('hidden', hasInviteEmpSelect && !isManualInviteEmp);
    }

    // 4. ルーム公開範囲（個人指定時は相手社員プルダウンを表示）
    const vis = el['select-room-visibility'] ? el['select-room-visibility'].value : 'site';
    state.roomVisibility = vis;
    if (el['select-target-employee']) {
      el['select-target-employee'].classList.toggle('hidden', vis !== 'person');
    }
    if (el['notify-email-row']) {
      el['notify-email-row'].classList.toggle('hidden', vis !== 'site' && vis !== 'person');
    }

    // 5. 待機ルーム一覧の絞り込みトグル（個人認証時は「対象のみ」／「全表示」を切り替え可能）
    if (el['btn-toggle-room-scope']) {
      el['btn-toggle-room-scope'].classList.toggle('hidden', !state.isPersonalAuth);
      el['btn-toggle-room-scope'].classList.toggle('is-active', state.showAllWaitingRooms);
      el['btn-toggle-room-scope'].textContent = state.showAllWaitingRooms ? 'すべて表示中' : '担当・自分宛て';
    }

    // 6. 過去記録ボタン（GAS URL設定済み時のみ表示）
    if (el['btn-open-past-records']) {
      el['btn-open-past-records'].classList.toggle('hidden', !state.settings.gasUrl);
    }
  }

  /* =========================================================
     個人専用URL認証 ＆ 待機中ルーム一覧（URL送信不要合流）
  ========================================================== */
  async function loadPersonalContext() {
    if (!state.settings.gasUrl || !state.settings.empId || !state.settings.empKey) {
      state.isPersonalAuth = false;
      el['personal-user-badge'].classList.add('hidden');
      syncLobbyVisibility();
      return;
    }
    try {
      const res = await postToGas({ action: 'get_personal_context' });
      if (res.employee && res.employee.name) {
        const emp = res.employee;
        state.isPersonalAuth = true;
        el['personal-user-name'].textContent = emp.name;
        el['personal-user-badge'].classList.remove('hidden');
        el['input-user-name'].value = emp.name;
        el['invite-user-name'].value = emp.name;
        state.selectedEmployeePageId = emp.id;
        state.personalSiteIds = Array.isArray(emp.siteIds) ? emp.siteIds : [];
        if (state.masterSites.length > 0) renderSiteMasterSelect();
        if (state.masterEmployees.length > 0) renderEmployeeMasterSelects();
        syncLobbyVisibility();
      } else {
        state.isPersonalAuth = false;
        el['personal-user-badge'].classList.add('hidden');
        syncLobbyVisibility();
      }
    } catch (err) {
      console.warn('個人専用URL認証確認エラー:', err.message);
      state.isPersonalAuth = false;
      el['personal-user-badge'].classList.add('hidden');
      syncLobbyVisibility();
    }
  }

  async function loadWaitingRooms(showFeedback = false) {
    const card = el['waiting-rooms-card'];
    if (!state.settings.gasUrl) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');

    try {
      const res = await postToGas({ action: 'list_rooms' });
      state.activeRooms = Array.isArray(res.rooms) ? res.rooms : [];
      renderWaitingRooms();
      if (showFeedback) showToast('待機中ルームを更新しました');
    } catch (err) {
      console.warn('待機中ルーム取得エラー:', err.message);
      if (showFeedback) showToast('ルーム一覧の取得に失敗しました: ' + err.message, 'warn');
    }
  }

  function renderWaitingRooms() {
    const cardEl = el['waiting-rooms-card'];
    const listEl = el['waiting-rooms-list'];
    const emptyEl = el['waiting-rooms-empty'];
    listEl.innerHTML = '';

    const personalSiteSet = new Set(state.personalSiteIds || []);
    const myEmpId = state.selectedEmployeePageId || '';
    const visibleRooms = state.activeRooms.filter((room) => {
      if (!state.isPersonalAuth || state.showAllWaitingRooms) return true;
      const vis = room.visibility || 'site';
      if (vis === 'person') {
        return Boolean(myEmpId && (room.targetEmpId === myEmpId || room.hostEmpId === myEmpId));
      }
      if (vis === 'all') return true;
      // 'site': 担当現場と一致、または自分が作成したルーム、または担当現場未設定時はすべて表示
      if (myEmpId && room.hostEmpId === myEmpId) return true;
      if (personalSiteSet.size === 0) return true;
      return Boolean(room.sitePageId && personalSiteSet.has(room.sitePageId));
    });

    if (visibleRooms.length === 0) {
      cardEl.classList.add('is-empty');
      emptyEl.textContent = state.activeRooms.length > 0 && state.isPersonalAuth && !state.showAllWaitingRooms
        ? '担当現場・自分宛ての待機ルームはありません（他現場 ' + state.activeRooms.length + '件）'
        : '待機中のルームはありません（自動更新中）';
      emptyEl.classList.remove('hidden');
      return;
    }
    cardEl.classList.remove('is-empty');
    emptyEl.classList.add('hidden');

    visibleRooms.forEach((room) => {
      const item = document.createElement('div');
      item.className = 'waiting-room-item';

      const info = document.createElement('div');
      info.className = 'waiting-room-info';

      const head = document.createElement('div');
      head.className = 'waiting-room-head';

      const pill = document.createElement('span');
      const isWaiting = room.status !== 'connected';
      pill.className = 'room-status-pill ' + (isWaiting ? 'is-waiting' : 'is-connected');
      pill.textContent = isWaiting ? '● 待機中' : '● 通話中';

      const siteSpan = document.createElement('span');
      siteSpan.className = 'waiting-room-site';
      siteSpan.textContent = room.siteName || '未指定現場';

      head.appendChild(pill);
      if (room.purpose === 'patrol') {
        const patrolPill = document.createElement('span');
        patrolPill.className = 'room-scope-pill is-patrol';
        patrolPill.textContent = '🦺 安全パトロール';
        head.appendChild(patrolPill);
      }
      if (room.visibility === 'person') {
        const scopePill = document.createElement('span');
        scopePill.className = 'room-scope-pill is-person';
        scopePill.textContent = room.targetEmpId === myEmpId ? '👤 あなた宛て' : '👤 ' + (room.targetEmpName || '個人指定');
        head.appendChild(scopePill);
      } else if (room.visibility === 'all') {
        const scopePill = document.createElement('span');
        scopePill.className = 'room-scope-pill';
        scopePill.textContent = '🌐 全公開';
        head.appendChild(scopePill);
      }
      head.appendChild(siteSpan);

      const isOfficeHost = room.hostSide === 'office';
      const meta = document.createElement('div');
      meta.className = 'waiting-room-meta';
      meta.textContent =
        (isOfficeHost ? '💻 会社側待機：' : '📱 現場側待機：')
        + (room.hostName || '山田太郎')
        + (room.startedTimeStr ? ' ／ 開始：' + room.startedTimeStr : '')
        + ' ／ ルーム：' + room.roomId;

      info.appendChild(head);
      info.appendChild(meta);

      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.className = 'btn btn-primary btn-lg';
      joinBtn.innerHTML = isOfficeHost
        ? '<span>📱</span><span>現場として参加</span>'
        : '<span>💻</span><span>会社として参加</span>';
      joinBtn.addEventListener('click', () => {
        const userName = el['input-user-name'].value.trim()
          || el['personal-user-name'].textContent.trim()
          || '山田太郎';
        if (room.sitePageId) {
          state.selectedSitePageId = room.sitePageId;
        }
        const joinSide = isOfficeHost ? 'field' : 'office';
        startSession('guest', room.roomId, room.siteName || '未指定現場', userName, joinSide, room.purpose || 'inspection');
      });

      item.appendChild(info);
      item.appendChild(joinBtn);
      listEl.appendChild(item);
    });
  }

  function startWaitingRoomsPolling() {
    stopWaitingRoomsPolling();
    if (!state.settings.gasUrl) return;
    loadWaitingRooms(false);
    state.waitingRoomsTimerId = setInterval(() => {
      if (!el['lobby-view'].classList.contains('hidden')) {
        loadWaitingRooms(false);
      }
    }, 10000);
  }

  function stopWaitingRoomsPolling() {
    if (state.waitingRoomsTimerId) {
      clearInterval(state.waitingRoomsTimerId);
      state.waitingRoomsTimerId = null;
    }
  }

  /* =========================================================
     過去の臨場記録（ロビーからNotion DB直結閲覧）
  ========================================================== */
  function openPastRecordsModal() {
    openModal('past-records-modal');
    loadPastRecords(false);
  }

  async function loadPastRecords(showFeedback = false) {
    const listEl = el['past-records-list'];
    if (!state.settings.gasUrl) {
      listEl.innerHTML = '<p class="empty-text">GAS URLを設定すると過去の記録を表示できます。</p>';
      return;
    }
    listEl.innerHTML = '<p class="empty-text">読み込み中...</p>';
    try {
      const res = await postToGas({
        action: 'list_records',
        sitePageId: state.isPersonalAuth ? '' : (state.selectedSitePageId || ''),
      });
      state.pastRecords = Array.isArray(res.records) ? res.records : [];
      renderPastRecords();
      if (showFeedback) showToast('過去の記録を更新しました');
    } catch (err) {
      listEl.innerHTML = '<p class="empty-text">読み込みに失敗しました: ' + err.message + '</p>';
    }
  }

  function renderPastRecords() {
    const listEl = el['past-records-list'];
    listEl.innerHTML = '';

    const filtered = state.pastRecords.filter((rec) => {
      if (state.pastRecordsFilter === 'all') return true;
      return rec.category === state.pastRecordsFilter;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = '<p class="empty-text">該当する記録がありません。</p>';
      return;
    }

    filtered.forEach((rec) => {
      const card = document.createElement('div');
      card.className = 'history-item';

      if (rec.imageUrl) {
        const img = document.createElement('img');
        img.className = 'history-thumb';
        img.src = rec.imageUrl;
        img.alt = rec.title || '記録写真';
        img.loading = 'lazy';
        card.appendChild(img);
      }

      const body = document.createElement('div');
      body.className = 'history-meta';

      const title = document.createElement('div');
      title.className = 'history-title';
      title.textContent = (rec.category ? '[' + rec.category + '] ' : '') + (rec.siteName || rec.title);
      body.appendChild(title);

      const sub = document.createElement('div');
      sub.className = 'history-sub';
      const dateStr = rec.date ? rec.date.slice(0, 16).replace('T', ' ') : '';
      sub.textContent = [dateStr, rec.author].filter(Boolean).join(' ／ ');
      body.appendChild(sub);

      if (rec.comment) {
        const comment = document.createElement('div');
        comment.className = 'history-comment';
        comment.textContent = rec.comment;
        body.appendChild(comment);
      }

      const links = document.createElement('div');
      links.className = 'history-links';
      if (rec.notionUrl) {
        const a = document.createElement('a');
        a.href = rec.notionUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = '📘 Notionで開く';
        links.appendChild(a);
      }
      if (rec.driveUrl) {
        const a = document.createElement('a');
        a.href = rec.driveUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = '📁 Driveで見る';
        links.appendChild(a);
      }
      if (links.childNodes.length > 0) {
        body.appendChild(links);
      }

      card.appendChild(body);
      listEl.appendChild(card);
    });
  }

  /* =========================================================
     イベントバインド
  ========================================================== */
  function bindEvents() {
    bindSideToggleGroup('invite-side-group');
    bindSideToggleGroup('create-side-group', (side) => {
      applyVisibilityDefaultsForSide(side);
      applyTodayPatrolTargetIfChecked();
    });
    bindSideToggleGroup('join-side-group');

    el['chk-patrol-mode'].addEventListener('change', () => {
      if (el['chk-patrol-mode'].checked) {
        applyTodayPatrolTargetIfChecked();
      }
    });

    el['btn-open-past-records'].addEventListener('click', openPastRecordsModal);
    el['btn-toggle-theme'].addEventListener('click', toggleTheme);
    el['btn-reload-past-records'].addEventListener('click', () => loadPastRecords(true));
    el['past-records-filter-group'].addEventListener('click', (ev) => {
      const chip = ev.target.closest('.chip');
      if (!chip) return;
      state.pastRecordsFilter = chip.dataset.filter || 'all';
      el['past-records-filter-group'].querySelectorAll('.chip').forEach((c) => {
        c.classList.toggle('active', c === chip);
      });
      renderPastRecords();
    });

    // 招待カードからの即参加
    el['btn-join-invited'].addEventListener('click', () => {
      const params = new URLSearchParams(window.location.search);
      const roomId = (params.get('room') || '').trim();
      const siteName = (params.get('site') || '未指定現場').trim();
      const userName = el['invite-user-name'].value.trim() || '山田太郎';
      const side = getSelectedSide('invite-side-group', 'office');
      if (!roomId) {
        showToast('招待ルーム番号が不正です。', 'error');
        return;
      }
      startSession('guest', roomId, siteName, userName, side, state.purpose);
    });

    el['btn-toggle-invite-options'].addEventListener('click', () => {
      state.showInviteOptions = true;
      syncLobbyVisibility();
    });

    el['btn-cancel-invite'].addEventListener('click', () => {
      el['invite-card'].classList.add('hidden');
      el['normal-lobby-card'].classList.remove('hidden');
    });

    el['btn-change-site'].addEventListener('click', () => {
      state.forceShowSiteSelector = true;
      syncLobbyVisibility();
      el['select-site-name'].focus();
    });

    // 待機中ルーム一覧更新・表示範囲切替
    el['btn-toggle-room-scope'].addEventListener('click', () => {
      state.showAllWaitingRooms = !state.showAllWaitingRooms;
      syncLobbyVisibility();
      renderWaitingRooms();
    });
    el['btn-refresh-rooms'].addEventListener('click', () => loadWaitingRooms(true));

    // ルーム公開範囲（現場別 / 個人指定 / 全員 / 非公開）
    el['select-room-visibility'].addEventListener('change', () => {
      syncLobbyVisibility();
    });
    el['select-target-employee'].addEventListener('change', (ev) => {
      const opt = ev.target.selectedOptions[0];
      state.targetEmpId = ev.target.value;
      state.targetEmpName = (opt && opt.dataset.empName) ? opt.dataset.empName : '';
    });

    // 現場・社員マスタ選択連動
    el['btn-reload-masters'].addEventListener('click', () => loadMasterOptions(true));

    el['select-site-name'].addEventListener('change', (ev) => {
      const val = ev.target.value;
      if (!val) {
        syncLobbyVisibility();
        return;
      }
      if (val === '__MANUAL__') {
        state.selectedSitePageId = '';
        syncLobbyVisibility();
        el['input-site-name'].focus();
        return;
      }
      const opt = ev.target.selectedOptions[0];
      el['input-site-name'].value = (opt && opt.dataset.siteName) ? opt.dataset.siteName : '';
      state.selectedSitePageId = val;
      syncLobbyVisibility();
    });

    el['input-site-name'].addEventListener('input', () => {
      state.selectedSitePageId = '';
    });

    el['select-user-name'].addEventListener('change', (ev) => {
      const val = ev.target.value;
      if (!val) {
        syncLobbyVisibility();
        return;
      }
      if (val === '__MANUAL__') {
        state.selectedEmployeePageId = '';
        syncLobbyVisibility();
        el['input-user-name'].focus();
        return;
      }
      const opt = ev.target.selectedOptions[0];
      el['input-user-name'].value = (opt && opt.dataset.empName) ? opt.dataset.empName : '';
      state.selectedEmployeePageId = val;
      syncLobbyVisibility();
    });

    el['input-user-name'].addEventListener('input', () => {
      state.selectedEmployeePageId = '';
    });

    el['invite-select-user-name'].addEventListener('change', (ev) => {
      const val = ev.target.value;
      if (!val) {
        syncLobbyVisibility();
        return;
      }
      if (val === '__MANUAL__') {
        state.selectedEmployeePageId = '';
        syncLobbyVisibility();
        el['invite-user-name'].focus();
        return;
      }
      const opt = ev.target.selectedOptions[0];
      el['invite-user-name'].value = (opt && opt.dataset.empName) ? opt.dataset.empName : '';
      state.selectedEmployeePageId = val;
      syncLobbyVisibility();
    });

    el['invite-user-name'].addEventListener('input', () => {
      state.selectedEmployeePageId = '';
    });

    // ルーム作成（ホスト）
    el['btn-create-room'].addEventListener('click', () => {
      const siteName = el['input-site-name'].value.trim() || '未指定現場';
      const userName = el['input-user-name'].value.trim() || '山田太郎';
      const side = getSelectedSide('create-side-group', 'field');
      const purpose = getSelectedPurpose();
      state.roomVisibility = el['select-room-visibility'] ? el['select-room-visibility'].value : 'site';
      if (state.roomVisibility === 'person' && !state.targetEmpId) {
        showToast('「特定の個人を指定」を選んだ場合は通知先の相手を選択してください。', 'warn');
        el['select-target-employee'].focus();
        return;
      }
      const roomId = generateRoomId();
      startSession('host', roomId, siteName, userName, side, purpose);
    });

    // ルーム参加（ゲスト）
    el['btn-join-room'].addEventListener('click', () => {
      const roomId = el['input-room-id'].value.trim();
      if (!roomId) {
        showToast('相手から届いたルーム番号を入力してください。', 'warn');
        el['input-room-id'].focus();
        return;
      }
      const siteName = el['input-site-name'].value.trim() || '未指定現場';
      const userName = el['input-user-name'].value.trim() || '山田太郎';
      const side = getSelectedSide('join-side-group', 'office');
      const purpose = getSelectedPurpose();
      startSession('guest', roomId, siteName, userName, side, purpose);
    });

    // 通話上部アクション
    el['btn-copy-invite'].addEventListener('click', copyInviteUrl);
    el['btn-waiting-copy'].addEventListener('click', copyInviteUrl);
    el['btn-share-invite'].addEventListener('click', shareInviteUrl);
    el['btn-waiting-share'].addEventListener('click', shareInviteUrl);
    el['btn-dismiss-waiting'].addEventListener('click', () => {
      el['waiting-overlay'].classList.add('hidden');
    });

    // 映像入替 & 指差しCanvas
    el['pip-container'].addEventListener('click', swapMainAndPip);
    el['pip-container'].addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        swapMainAndPip();
      }
    });
    el['pointer-canvas'].addEventListener('pointerdown', handleCanvasPointerDown);

    // 下部コントロールバー＆その他メニュー
    el['btn-toggle-pointer'].addEventListener('click', togglePointerMode);
    el['btn-capture'].addEventListener('click', openSnapshotCapture);
    el['btn-fullscreen-capture'].addEventListener('click', openSnapshotCapture);
    el['btn-switch-camera'].addEventListener('click', switchCamera);
    el['btn-toggle-mic'].addEventListener('click', toggleMic);
    el['btn-more-controls'].addEventListener('click', toggleMoreMenu);
    el['btn-close-more-menu'].addEventListener('click', closeAllPopovers);
    el['btn-landscape-crop'].addEventListener('click', () => {
      toggleLandscapeCrop();
    });
    el['btn-rotate-video'].addEventListener('click', () => {
      rotateLocalVideo();
    });
    el['btn-open-pointer-settings'].addEventListener('click', openPointerSettingsPopover);
    el['btn-banner-pointer-settings'].addEventListener('click', openPointerSettingsPopover);
    el['btn-close-pointer-settings'].addEventListener('click', closeAllPopovers);
    el['btn-toggle-speaker'].addEventListener('click', toggleSpeaker);
    el['btn-toggle-fullscreen'].addEventListener('click', () => setFullscreenUi(!state.isFullscreenUi));
    el['btn-menu-fullscreen'].addEventListener('click', () => setFullscreenUi(true));
    el['btn-exit-fullscreen'].addEventListener('click', () => setFullscreenUi(false));
    el['btn-menu-settings'].addEventListener('click', () => {
      closeAllPopovers();
      openSettingsModal();
    });
    el['btn-clear-pointers'].addEventListener('click', () => clearAllPointers(true));
    el['btn-end-call'].addEventListener('click', endCall);

    // マーカー種類・色・消去時間切替
    el['pointer-shape-group'].addEventListener('click', (ev) => {
      const btn = ev.target.closest('.pop-chip');
      if (!btn || !btn.dataset.shape) return;
      state.settings.pointerShape = btn.dataset.shape;
      saveSettingsToStorage();
      syncPointerSettingsUI();
    });
    el['pointer-color-group'].addEventListener('click', (ev) => {
      const btn = ev.target.closest('.color-swatch');
      if (!btn || !btn.dataset.color) return;
      state.settings.pointerColor = btn.dataset.color;
      saveSettingsToStorage();
      syncPointerSettingsUI();
    });
    el['pointer-duration-group'].addEventListener('click', (ev) => {
      const btn = ev.target.closest('.pop-chip');
      if (!btn || btn.dataset.duration === undefined) return;
      state.settings.pointerDurationMs = Number(btn.dataset.duration);
      saveSettingsToStorage();
      syncPointerSettingsUI();
    });

    // 音声メモ・記録モーダル
    el['btn-open-minutes'].addEventListener('click', () => {
      closeAllPopovers();
      switchMinutesTab('tab-minutes');
      openModal('minutes-modal');
    });
    el['btn-open-history'].addEventListener('click', () => {
      switchMinutesTab('tab-history');
      openModal('minutes-modal');
    });

    // スナップショットモーダル
    el['chk-burn-pointer'].addEventListener('change', renderSnapshotPreview);
    el['category-chips'].addEventListener('click', (ev) => {
      const chip = ev.target.closest('.chip');
      if (!chip) return;
      el['category-chips'].querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.selectedCategory = chip.dataset.category || '現場確認';
    });
    el['btn-download-local'].addEventListener('click', downloadSnapshotLocal);
    el['btn-upload-snapshot'].addEventListener('click', uploadSnapshotToGas);

    // 音声文字起こし・AI議事録
    el['btn-toggle-speech'].addEventListener('click', toggleSpeechRecognition);
    el['btn-generate-summary'].addEventListener('click', generateAiSummary);
    el['btn-copy-summary'].addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(el['ai-summary-text'].textContent || '');
        showToast('AI議事録をコピーしました');
      } catch (_) {
        showToast('コピーに失敗しました', 'error');
      }
    });

    // タブ切替
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchMinutesTab(btn.dataset.tab);
      });
    });

    // 設定モーダル
    el['btn-open-settings-lobby'].addEventListener('click', openSettingsModal);
    el['btn-open-settings-call'].addEventListener('click', openSettingsModal);
    el['btn-save-settings'].addEventListener('click', saveSettingsFromModal);
    el['btn-reset-settings'].addEventListener('click', resetSettings);
    el['btn-test-gas'].addEventListener('click', testGasConnection);

    // モーダル閉じるボタン＆背景クリック
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) {
          backdrop.classList.add('hidden');
        }
      });
    });

    // ページ離脱時にメディア解放＆待機ルーム登録解除
    window.addEventListener('beforeunload', () => {
      if (state.role === 'host' && state.roomId && state.settings.gasUrl && navigator.sendBeacon) {
        try {
          const blob = new Blob([JSON.stringify({
            action: 'unregister_room',
            roomId: state.roomId,
            token: state.settings.apiToken || '',
            empId: state.settings.empId || '',
            empKey: state.settings.empKey || '',
          })], { type: 'text/plain;charset=utf-8' });
          navigator.sendBeacon(state.settings.gasUrl, blob);
        } catch (_) {}
      }
      cleanupSession();
    });
  }

  function switchMinutesTab(tabId) {
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('hidden', panel.id !== tabId);
    });
  }

  /* =========================================================
     起動エントリーポイント
  ========================================================== */
  document.addEventListener('DOMContentLoaded', () => {
    cacheElements();
    initTheme();
    loadSettings();
    updateSettingsBadge();
    applyUrlParameters();
    bindEvents();
    loadPersonalContext().then(() => {
      loadMasterOptions(false);
      startWaitingRoomsPolling();
    });
  });
})();
