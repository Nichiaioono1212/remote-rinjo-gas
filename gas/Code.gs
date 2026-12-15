/**
 * 建設現場向け「遠隔臨場・リモート指差し・証跡自動保存」Webアプリ
 * バックエンド API (Google Apps Script)
 * Version: v1.3.0 (Notion API 2025-09-03 データソースAPI・スキルテンプレ準拠版)
 *
 * 必須・任意のスクリプトプロパティ（プロジェクトの設定 > スクリプト プロパティ）:
 * - DRIVE_ROOT_FOLDER_ID     : [必須] 証拠写真を保存するGoogle Drive親フォルダID（URL貼付も可）
 * - API_ACCESS_TOKEN         : [推奨] フロントエンドからのアクセス認証用パスコード
 * - DRIVE_SHARE_ANYONE       : [任意] "true" で保存ファイルにリンク閲覧権限を付与（デフォルト: false）
 * - SPREADSHEET_ID           : [任意] 臨場記録・議事録を保存するスプレッドシートID（URL貼付も可）
 * - NOTION_TOKEN             : [任意] Notion Integration Token
 * - RECORD_DATA_SOURCE_ID    : [任意] 臨場記録を保存するNotionデータソースID（旧 NOTION_DATABASE_ID も互換読込）
 * - SITE_DATA_SOURCE_ID      : [任意] 「現場」リレーション自動紐づけ用の現場_DBデータソースID（旧 SITE_DATABASE_ID も互換読込）
 * - EMPLOYEE_DATA_SOURCE_ID  : [任意] 「担当者」リレーション自動紐づけ用の社員_DBデータソースID（旧 EMPLOYEE_DATABASE_ID も互換読込）
 * - GEMINI_API_KEY           : [任意] AI議事録要約用のGemini APIキー
 * - GEMINI_MODEL             : [任意] 使用するGeminiモデル名
 */

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_API_VERSION = '2025-09-03';
const SHEET_NAME_SNAPSHOTS = '臨場記録';
const SHEET_NAME_MINUTES = 'AI議事録';
const ACTIVE_ROOMS_CACHE_KEY = 'ACTIVE_RINJO_ROOMS_V1';
const ROOM_TTL_MS = 30 * 60 * 1000; // 30分無通信で一覧から自動期限切れ
const DEFAULT_PATROL_SCHEDULE_DS = '432def9d-5bfb-816c-9b29-000b1a3b0b22'; // 安全パトロール年間予定_DB

/**
 * Google Drive / スプレッドシートのURLまたはIDからID部分を抽出
 */
function extractGoogleId_(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const folderMatch = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return folderMatch[1];
  const sheetMatch = s.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetMatch) return sheetMatch[1];
  const idParamMatch = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];
  return s;
}

/**
 * NotionのURL・collection://・UUID文字列からUUID/32桁IDを抽出
 */
function extractNotionId_(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const clean = s.split('?')[0];
  const uuidMatch = clean.match(/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[0-9a-fA-F]{32})/);
  return uuidMatch ? uuidMatch[1] : s;
}

/**
 * スクリプトプロパティ一括取得
 */
function getConfig_() {
  const props = PropertiesService.getScriptProperties();
  return {
    driveRootFolderId: extractGoogleId_(props.getProperty('DRIVE_ROOT_FOLDER_ID')),
    apiAccessToken: (props.getProperty('API_ACCESS_TOKEN') || '').trim(),
    driveShareAnyone: (props.getProperty('DRIVE_SHARE_ANYONE') || '').trim().toLowerCase() === 'true',
    spreadsheetId: extractGoogleId_(props.getProperty('SPREADSHEET_ID')),
    notionToken: (props.getProperty('NOTION_TOKEN') || '').trim(),
    recordDataSourceId: extractNotionId_(
      props.getProperty('RECORD_DATA_SOURCE_ID') || props.getProperty('NOTION_DATABASE_ID')
    ),
    siteDataSourceId: extractNotionId_(
      props.getProperty('SITE_DATA_SOURCE_ID') || props.getProperty('SITE_DATABASE_ID')
    ),
    employeeDataSourceId: extractNotionId_(
      props.getProperty('EMPLOYEE_DATA_SOURCE_ID') || props.getProperty('EMPLOYEE_DATABASE_ID')
    ),
    patrolScheduleDataSourceId: extractNotionId_(
      props.getProperty('PATROL_SCHEDULE_DATA_SOURCE_ID') || DEFAULT_PATROL_SCHEDULE_DS
    ),
    geminiApiKey: (props.getProperty('GEMINI_API_KEY') || '').trim(),
    geminiModel: (props.getProperty('GEMINI_MODEL') || '').trim(),
    frontendBaseUrl: (props.getProperty('FRONTEND_BASE_URL') || '').trim(),
    gasWebappUrl: (props.getProperty('GAS_WEBAPP_URL') || '').trim(),
  };
}

/**
 * JSONレスポンス生成ヘルパー
 */
function createJsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 定数時間風の文字列比較
 */
function safeEqual_(a, b) {
  const s1 = String(a || '');
  const s2 = String(b || '');
  if (!s1 || s1.length !== s2.length) return false;
  let diff = 0;
  for (let i = 0; i < s1.length; i++) {
    diff |= s1.charCodeAt(i) ^ s2.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * アクセストークンまたは個人専用キーによるリクエスト認証
 */
function verifyRequestAuth_(config, payload) {
  // 1. API_ACCESS_TOKEN 未設定時はオープン
  if (!config.apiAccessToken) {
    return { ok: true, mode: 'open', employee: null };
  }

  // 2. 共通APIパスコード一致
  const providedToken = String(payload.token || '').trim();
  if (providedToken && safeEqual_(providedToken, config.apiAccessToken)) {
    return { ok: true, mode: 'token', employee: null };
  }

  // 3. 個人専用URL（empId + empKey）での認証
  const empId = extractNotionId_(payload.empId || '');
  const empKey = String(payload.empKey || '').trim();
  if (empId && empKey && config.notionToken && config.employeeDataSourceId) {
    const profile = getVerifiedEmployeeProfile_(config, empId, empKey);
    if (profile) {
      return { ok: true, mode: 'personal', employee: profile };
    }
  }

  return { ok: false, mode: 'denied', employee: null };
}

/**
 * 個人専用キー検証＆社員プロフィール取得（CacheService 5分キャッシュ）
 */
function getVerifiedEmployeeProfile_(config, empId, empKey) {
  const cache = CacheService.getScriptCache();
  const cacheKey = 'RINJO_EMP_AUTH_' + empId;
  let cached = null;
  try {
    const raw = cache.get(cacheKey);
    if (raw) cached = JSON.parse(raw);
  } catch (_) {}

  if (!cached) {
    try {
      const page = notionRequest_(config, '/pages/' + encodeURIComponent(empId), 'get');
      const props = page.properties || {};
      const enabled = Boolean(props['遠隔臨場アプリ有効'] && props['遠隔臨場アプリ有効'].checkbox);
      const storedKey = extractNotionPlainText_(props['遠隔臨場アクセスキー']);
      const name = extractNotionPlainText_(props['氏名']);
      const role = extractNotionPlainText_(props['役職']);
      const siteIds = (props['担当現場'] && Array.isArray(props['担当現場'].relation))
        ? props['担当現場'].relation.map(function (r) { return r.id; })
        : [];
      cached = { enabled: enabled, storedKey: storedKey, name: name, role: role, siteIds: siteIds };
      cache.put(cacheKey, JSON.stringify(cached), 300);
    } catch (err) {
      console.warn('個人認証ページ取得エラー:', err.message);
      return null;
    }
  }

  if (!cached || !cached.enabled || !cached.storedKey) return null;
  if (!safeEqual_(empKey, cached.storedKey)) return null;

  return {
    id: empId,
    name: cached.name,
    role: cached.role,
    siteIds: cached.siteIds || [],
  };
}

/**
 * GET エンドポイント（疎通確認・設定状態チェック）
 * 秘密情報の値は返却せず、設定有無フラグのみ返却します。
 */
function doGet(e) {
  try {
    const config = getConfig_();
    return createJsonResponse_({
      ok: true,
      service: 'remote-rinjo-gas-api',
      version: 'v1.3.0',
      timestamp: new Date().toISOString(),
      configured: {
        drive: Boolean(config.driveRootFolderId),
        spreadsheet: Boolean(config.spreadsheetId),
        notion: Boolean(config.notionToken && config.recordDataSourceId),
        gemini: Boolean(config.geminiApiKey && config.geminiModel),
        authRequired: Boolean(config.apiAccessToken),
      },
    });
  } catch (err) {
    return createJsonResponse_({
      ok: false,
      error: 'GET処理でエラーが発生しました: ' + err.message,
    });
  }
}

/**
 * POST エンドポイント
 * CORSプリフライト回避のため、フロントエンドは Content-Type: text/plain でJSON文字列を送信します。
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return createJsonResponse_({
        ok: false,
        error: 'リクエストボディが空です。',
      });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return createJsonResponse_({
        ok: false,
        error: 'JSONの解析に失敗しました: ' + parseErr.message,
      });
    }

    const config = getConfig_();
    const auth = verifyRequestAuth_(config, payload);
    if (!auth.ok) {
      return createJsonResponse_({
        ok: false,
        code: 'UNAUTHORIZED',
        error: '認証に失敗しました。パスコードまたは個人専用URLを確認してください。',
      });
    }

    const action = String(payload.action || '').trim();
    switch (action) {
      case 'test_connection':
        return createJsonResponse_(handleTestConnection_(config));

      case 'get_personal_context':
        return createJsonResponse_(handleGetPersonalContext_(config, payload, auth));

      case 'get_master_options':
        return createJsonResponse_(handleGetMasterOptions_(config));

      case 'register_room':
        return createJsonResponse_(handleRegisterRoom_(payload, auth, config));

      case 'update_room_status':
        return createJsonResponse_(handleUpdateRoomStatus_(payload));

      case 'unregister_room':
        return createJsonResponse_(handleUnregisterRoom_(payload));

      case 'list_rooms':
        return createJsonResponse_(handleListRooms_(auth));

      case 'list_records':
        return createJsonResponse_(handleListRecords_(config, payload, auth));

      case 'save_snapshot':
        return createJsonResponse_(handleSaveSnapshot_(config, payload));

      case 'summarize_meeting':
        return createJsonResponse_(handleSummarizeMeeting_(config, payload));

      default:
        return createJsonResponse_({
          ok: false,
          error: '未対応のアクションです: ' + action,
        });
    }
  } catch (err) {
    console.error('doPost error:', err);
    return createJsonResponse_({
      ok: false,
      error: err.message || 'サーバー内部エラーが発生しました。',
    });
  }
}

/**
 * 接続テストハンドラ
 */
function handleTestConnection_(config) {
  const checks = {
    drive: { ok: false, message: 'DRIVE_ROOT_FOLDER_ID が未設定です。' },
    spreadsheet: { ok: false, message: '未設定（任意）' },
    notion: { ok: false, message: '未設定（任意）' },
    gemini: { ok: false, message: '未設定（任意）' },
  };

  if (config.driveRootFolderId) {
    try {
      const folder = DriveApp.getFolderById(config.driveRootFolderId);
      checks.drive = { ok: true, message: '接続OK（フォルダ名: ' + folder.getName() + '）' };
    } catch (err) {
      checks.drive = { ok: false, message: 'Driveフォルダにアクセスできません: ' + err.message };
    }
  }

  if (config.spreadsheetId) {
    try {
      const ss = SpreadsheetApp.openById(config.spreadsheetId);
      checks.spreadsheet = { ok: true, message: '接続OK（ファイル名: ' + ss.getName() + '）' };
    } catch (err) {
      checks.spreadsheet = { ok: false, message: 'スプレッドシートにアクセスできません: ' + err.message };
    }
  }

  if (config.notionToken && config.recordDataSourceId) {
    try {
      const ds = fetchNotionDataSource_(config, config.recordDataSourceId);
      const dbTitle = (ds.title || []).map(function (t) { return t.plain_text; }).join('') || '名称未設定DB';
      let extra = '';
      if (config.siteDataSourceId) {
        const siteDs = fetchNotionDataSource_(config, config.siteDataSourceId);
        const siteTitle = (siteDs.title || []).map(function (t) { return t.plain_text; }).join('') || '現場_DB';
        extra += ' / 現場紐づけ: ' + siteTitle;
      }
      if (config.employeeDataSourceId) {
        const empDs = fetchNotionDataSource_(config, config.employeeDataSourceId);
        const empTitle = (empDs.title || []).map(function (t) { return t.plain_text; }).join('') || '社員_DB';
        extra += ' / 担当者紐づけ: ' + empTitle;
      }
      checks.notion = { ok: true, message: '接続OK（データソース: ' + dbTitle + extra + '）' };
    } catch (err) {
      checks.notion = { ok: false, message: 'Notion接続エラー: ' + err.message };
    }
  } else if (config.notionToken || config.recordDataSourceId) {
    checks.notion = { ok: false, message: 'NOTION_TOKEN と RECORD_DATA_SOURCE_ID の両方が必要です。' };
  }

  if (config.geminiApiKey && config.geminiModel) {
    checks.gemini = { ok: true, message: '設定済み（AI要約利用可能）' };
  } else if (config.geminiApiKey || config.geminiModel) {
    checks.gemini = { ok: false, message: 'GEMINI_API_KEY と GEMINI_MODEL の両方が必要です。' };
  }

  return {
    ok: checks.drive.ok,
    message: checks.drive.ok
      ? 'GASバックエンドへの接続に成功しました。'
      : '接続できましたが、Google Drive保存先フォルダの設定を確認してください。',
    checks: checks,
  };
}

/**
 * スナップショット保存ハンドラ
 */
function handleSaveSnapshot_(config, payload) {
  if (!config.driveRootFolderId) {
    throw new Error('GASのスクリプトプロパティに DRIVE_ROOT_FOLDER_ID が設定されていません。');
  }

  const rawImage = String(payload.imageBase64 || '');
  if (!rawImage) {
    throw new Error('画像データ（imageBase64）が空です。');
  }

  const now = new Date();
  const timestampStr = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  const fileDateStr = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyyMMdd_HHmmss');

  const siteName = sanitizeText_(payload.siteName || '未指定現場', 80);
  const roomId = sanitizeText_(payload.roomId || 'unknown', 60);
  const authorName = sanitizeText_(payload.authorName || '山田太郎', 40);
  const authorRole = sanitizeText_(payload.authorRole || '参加者', 20);
  const category = sanitizeText_(payload.category || '現場確認', 30);
  const comment = sanitizeText_(payload.comment || '', 1000);
  const hasPointer = Boolean(payload.hasPointer);
  const sitePageId = sanitizeText_(payload.sitePageId || '', 64);
  const employeePageId = sanitizeText_(payload.employeePageId || '', 64);

  // 1. Base64デコード & Google Drive保存
  const mimeMatch = rawImage.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const ext = mimeType === 'image/png' ? 'png' : 'jpg';
  const base64Body = rawImage.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

  const bytes = Utilities.base64Decode(base64Body);
  const safeFileSite = sanitizeFileName_(siteName);
  const safeFileAuthor = sanitizeFileName_(authorName);
  const fileName = fileDateStr + '_' + safeFileSite + '_' + safeFileAuthor + '.' + ext;
  const blob = Utilities.newBlob(bytes, mimeType, fileName);

  const rootFolder = DriveApp.getFolderById(config.driveRootFolderId);
  const siteFolder = getOrCreateSubFolder_(rootFolder, safeFileSite);
  const file = siteFolder.createFile(blob);

  if (config.driveShareAnyone) {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  }

  const fileId = file.getId();
  const fileUrl = file.getUrl();
  const directViewUrl = 'https://drive.google.com/uc?export=view&id=' + fileId;

  const warnings = [];

  // 2. Notion登録（設定されている場合）
  let notionPageUrl = '';
  if (config.notionToken && config.recordDataSourceId) {
    try {
      const notionRes = createNotionSnapshotPage_(config, {
        timestampIso: now.toISOString(),
        timestampStr: timestampStr,
        roomId: roomId,
        siteName: siteName,
        sitePageId: sitePageId,
        authorName: authorName,
        authorRole: authorRole,
        employeePageId: employeePageId,
        category: category,
        comment: comment,
        hasPointer: hasPointer,
        blob: blob,
        mimeType: mimeType,
        fileName: fileName,
        fileUrl: fileUrl,
        directViewUrl: directViewUrl,
      });
      notionPageUrl = notionRes.url || '';
    } catch (notionErr) {
      console.error('Notion save failed:', notionErr);
      warnings.push('Notion保存をスキップしました: ' + notionErr.message);
    }
  }

  // 3. スプレッドシート記録（設定されている場合）
  let spreadsheetLogged = false;
  if (config.spreadsheetId) {
    try {
      appendSnapshotToSheet_(config.spreadsheetId, [
        timestampStr,
        roomId,
        siteName,
        authorName,
        authorRole,
        category,
        comment,
        hasPointer ? 'あり' : 'なし',
        fileName,
        fileUrl,
        notionPageUrl,
      ]);
      spreadsheetLogged = true;
    } catch (sheetErr) {
      console.error('Spreadsheet save failed:', sheetErr);
      warnings.push('スプレッドシート記録をスキップしました: ' + sheetErr.message);
    }
  }

  return {
    ok: true,
    timestamp: timestampStr,
    fileId: fileId,
    fileName: fileName,
    folderName: siteFolder.getName(),
    fileUrl: fileUrl,
    notionPageUrl: notionPageUrl,
    spreadsheetLogged: spreadsheetLogged,
    warnings: warnings,
  };
}

/**
 * AI議事録・臨場記録要約ハンドラ（Gemini API連携）
 */
function handleSummarizeMeeting_(config, payload) {
  if (!config.geminiApiKey || !config.geminiModel) {
    throw new Error(
      'AI要約を使用するには、GASのスクリプトプロパティに GEMINI_API_KEY と GEMINI_MODEL を設定してください。'
    );
  }

  const transcript = String(payload.transcript || '').trim();
  const snapshots = Array.isArray(payload.snapshots) ? payload.snapshots : [];
  if (!transcript && snapshots.length === 0) {
    throw new Error('要約対象の音声メモまたは撮影記録がありません。');
  }

  const now = new Date();
  const timestampStr = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  const siteName = sanitizeText_(payload.siteName || '未指定現場', 80);
  const sitePageId = sanitizeText_(payload.sitePageId || '', 64);
  const roomId = sanitizeText_(payload.roomId || 'unknown', 60);
  const participants = sanitizeText_(payload.participants || '山田太郎', 200);
  const purpose = payload.purpose === 'patrol' ? 'patrol' : 'inspection';

  const snapshotLines = snapshots.map(function (s, idx) {
    return (idx + 1) + '. [' + (s.timestamp || '') + '] '
      + (s.category || '現場確認') + ' / '
      + (s.authorName || '') + ': '
      + (s.comment || '（コメントなし）')
      + (s.fileUrl ? ' (' + s.fileUrl + ')' : '');
  }).join('\n');

  const prompt = [
    'あなたは建設現場の遠隔臨場（立会検査・現場確認）の記録を作成する施工管理アシスタントです。',
    '以下の情報をもとに、発注者・現場担当者・協力業者が後から確認しやすい簡潔で正確な「遠隔臨場 議事録・立会結果要約」を日本語のマークダウン形式で作成してください。',
    '',
    '【出力フォーマット】',
    '## 1. 立会概要',
    '- 日時・現場名・参加者・主な確認工種',
    '## 2. 確認結果・合否判断',
    '- 確認できた内容と合否・承認事項（不明な場合は「要確認」と明記）',
    '## 3. 是正指示・注意事項',
    '- 指摘事項、是正が必要な箇所、納まり確認のポイント',
    '## 4. 次回アクション・担当者',
    '- 誰がいつまでに何をするか（箇条書き）',
    '',
    '【遠隔臨場データ】',
    '日時: ' + timestampStr,
    '現場名: ' + siteName,
    'ルーム番号: ' + roomId,
    '参加者: ' + participants,
    '',
    '【撮影された証拠写真・メモ一覧】',
    snapshotLines || '（写真記録なし）',
    '',
    '【通話中の音声メモ・文字起こし】',
    transcript || '（文字起こしなし）',
  ].join('\n');

  const summary = callGeminiApi_(config.geminiApiKey, config.geminiModel, prompt);
  const warnings = [];

  // Notion保存（任意）
  let notionPageUrl = '';
  if (config.notionToken && config.recordDataSourceId) {
    try {
      const notionRes = createNotionMinutesPage_(config, {
        timestampIso: now.toISOString(),
        timestampStr: timestampStr,
        roomId: roomId,
        siteName: siteName,
        sitePageId: sitePageId,
        participants: participants,
        purpose: purpose,
        summary: summary,
        transcript: transcript,
        snapshots: snapshots,
      });
      notionPageUrl = notionRes.url || '';
    } catch (notionErr) {
      console.error('Notion minutes save failed:', notionErr);
      warnings.push('Notionへの議事録保存をスキップしました: ' + notionErr.message);
    }
  }

  // スプレッドシート保存（任意）
  let spreadsheetLogged = false;
  if (config.spreadsheetId) {
    try {
      appendMinutesToSheet_(config.spreadsheetId, [
        timestampStr,
        roomId,
        siteName,
        participants,
        snapshots.length,
        summary,
        transcript,
        notionPageUrl,
      ]);
      spreadsheetLogged = true;
    } catch (sheetErr) {
      console.error('Spreadsheet minutes save failed:', sheetErr);
      warnings.push('スプレッドシートへの議事録保存をスキップしました: ' + sheetErr.message);
    }
  }

  return {
    ok: true,
    timestamp: timestampStr,
    summary: summary,
    notionPageUrl: notionPageUrl,
    spreadsheetLogged: spreadsheetLogged,
    warnings: warnings,
  };
}

/**
 * Gemini API 呼び出し（429/5xx一時エラー時リトライ対応）
 */
function callGeminiApi_(apiKey, modelName, promptText) {
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/'
    + encodeURIComponent(modelName)
    + ':generateContent?key=' + encodeURIComponent(apiKey);

  const reqBody = {
    contents: [
      {
        role: 'user',
        parts: [{ text: promptText }],
      },
    ],
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 2048,
    },
  };

  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) Utilities.sleep(1000 * attempt);
    const res = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(reqBody),
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    const bodyText = res.getContentText();
    if (code >= 200 && code < 300) {
      const json = JSON.parse(bodyText);
      const candidates = json.candidates || [];
      if (!candidates.length || !candidates[0].content || !candidates[0].content.parts) {
        throw new Error('Gemini APIから有効な要約テキストが返却されませんでした。');
      }
      return candidates[0].content.parts
        .map(function (p) { return p.text || ''; })
        .join('\n')
        .trim();
    }
    lastErr = new Error('Gemini APIエラー (HTTP ' + code + '): ' + bodyText.slice(0, 300));
    if (code !== 429 && code < 500) break;
  }
  throw lastErr;
}

/**
 * Google Drive サブフォルダ取得または作成
 */
function getOrCreateSubFolder_(parentFolder, folderName) {
  const iter = parentFolder.getFoldersByName(folderName);
  if (iter.hasNext()) {
    return iter.next();
  }
  return parentFolder.createFolder(folderName);
}

/**
 * Sheets 数式注入防止（=, +, -, @ で始まる文字列を無害化）
 */
function sanitizeSheetCell_(val) {
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  const s = String(val === undefined || val === null ? '' : val);
  if (/^[=+\-@]/.test(s)) {
    return "'" + s;
  }
  return s;
}

/**
 * スプレッドシート（臨場記録シート）追記（LockServiceによる排他制御）
 */
function appendSnapshotToSheet_(spreadsheetId, rowValues) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(spreadsheetId);
    let sheet = ss.getSheetByName(SHEET_NAME_SNAPSHOTS);
    if (!sheet) {
      sheet = ss.insertSheet(SHEET_NAME_SNAPSHOTS);
      sheet.appendRow([
        '記録日時',
        'ルーム番号',
        '現場名',
        '撮影者',
        '立場',
        '種別',
        'コメント・指示内容',
        '指差しマーカー',
        'ファイル名',
        'Google Drive画像URL',
        'NotionページURL',
      ]);
      sheet.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#e2e8f0');
      sheet.setFrozenRows(1);
    }
    sheet.appendRow(rowValues.map(sanitizeSheetCell_));
  } finally {
    lock.releaseLock();
  }
}

/**
 * スプレッドシート（AI議事録シート）追記（LockServiceによる排他制御）
 */
function appendMinutesToSheet_(spreadsheetId, rowValues) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(spreadsheetId);
    let sheet = ss.getSheetByName(SHEET_NAME_MINUTES);
    if (!sheet) {
      sheet = ss.insertSheet(SHEET_NAME_MINUTES);
      sheet.appendRow([
        '作成日時',
        'ルーム番号',
        '現場名',
        '参加者',
        '撮影枚数',
        'AI議事録要約',
        '音声メモ原文',
        'NotionページURL',
      ]);
      sheet.getRange(1, 1, 1, 8).setFontWeight('bold').setBackground('#e2e8f0');
      sheet.setFrozenRows(1);
    }
    sheet.appendRow(rowValues.map(sanitizeSheetCell_));
  } finally {
    lock.releaseLock();
  }
}

/**
 * Notion API 共通呼び出し（2025-09-03 + 429/5xxリトライ対応）
 */
function notionRequest_(config, path, method, payloadObj) {
  const url = NOTION_API_BASE + path;
  const options = {
    method: method || 'get',
    headers: {
      Authorization: 'Bearer ' + config.notionToken,
      'Notion-Version': NOTION_API_VERSION,
    },
    muteHttpExceptions: true,
  };
  if (payloadObj !== undefined) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payloadObj);
  }

  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      Utilities.sleep(800 * Math.pow(2, attempt - 1));
    }
    const res = UrlFetchApp.fetch(url, options);
    const code = res.getResponseCode();
    const text = res.getContentText();
    if (code >= 200 && code < 300) {
      return JSON.parse(text);
    }
    lastErr = { code: code, text: text };
    if (code !== 429 && code < 500) break;
  }

  const errMsg = lastErr
    ? 'HTTP ' + lastErr.code + ': ' + lastErr.text.slice(0, 280)
    : 'Notion API通信エラー';
  const err = new Error(errMsg);
  err.httpStatus = lastErr ? lastErr.code : 0;
  throw err;
}

/**
 * データベースIDが渡された場合もデータソースIDへ自動解決する
 */
function resolveDataSourceId_(config, idOrDbId) {
  try {
    const ds = notionRequest_(config, '/data_sources/' + encodeURIComponent(idOrDbId), 'get');
    return { dataSourceId: ds.id || idOrDbId, meta: ds };
  } catch (err) {
    if (err.httpStatus === 404) {
      // 旧仕様のデータベースIDが設定されていた場合は /databases/{id} から data_sources[0].id を解決
      const db = notionRequest_(config, '/databases/' + encodeURIComponent(idOrDbId), 'get');
      const dataSources = db.data_sources || [];
      if (dataSources.length > 0 && dataSources[0].id) {
        const ds = notionRequest_(config, '/data_sources/' + encodeURIComponent(dataSources[0].id), 'get');
        return { dataSourceId: ds.id || dataSources[0].id, meta: ds };
      }
    }
    throw err;
  }
}

/**
 * Notion データソーススキーマ取得
 */
function fetchNotionDataSource_(config, dataSourceId) {
  return resolveDataSourceId_(config, dataSourceId || config.recordDataSourceId).meta;
}

/**
 * 現場_DB・社員_DBからフロントエンド用選択肢を取得
 */
function handleGetMasterOptions_(config) {
  const sites = [];
  const employees = [];
  const warnings = [];

  if (config.notionToken && config.siteDataSourceId) {
    try {
      const resolvedSite = resolveDataSourceId_(config, config.siteDataSourceId);
      const pages = queryAllNotionDataSource_(config, resolvedSite.dataSourceId, null, 200);
      pages.forEach(function (page) {
        const props = page.properties || {};
        const name = extractNotionPlainText_(props['工事名']);
        if (!name) return;
        const hidden = Boolean(props['ポータル非表示'] && props['ポータル非表示'].checkbox);
        const statusName = props['ステータス'] && props['ステータス'].status ? props['ステータス'].status.name : '';
        if (hidden || statusName === '完了' || statusName === '休止中') {
          return;
        }
        const shortName = extractNotionPlainText_(props['略称']);
        const code = extractNotionPlainText_(props['工事番号']);
        const isMain = Boolean(props['メイン現場'] && props['メイン現場'].checkbox);
        sites.push({
          id: page.id,
          name: name,
          shortName: shortName,
          code: code,
          status: statusName,
          isMain: isMain,
        });
      });
      sites.sort(function (a, b) {
        if (a.isMain !== b.isMain) return a.isMain ? -1 : 1;
        return a.name.localeCompare(b.name, 'ja');
      });
    } catch (err) {
      warnings.push('現場_DB取得エラー: ' + err.message);
    }
  }

  if (config.notionToken && config.employeeDataSourceId) {
    try {
      const resolvedEmp = resolveDataSourceId_(config, config.employeeDataSourceId);
      const pages = queryAllNotionDataSource_(config, resolvedEmp.dataSourceId, null, 200);
      pages.forEach(function (page) {
        const props = page.properties || {};
        const name = extractNotionPlainText_(props['氏名']);
        if (!name) return;
        const role = extractNotionPlainText_(props['役職']);
        employees.push({
          id: page.id,
          name: name,
          role: role,
        });
      });
      employees.sort(function (a, b) {
        return a.name.localeCompare(b.name, 'ja');
      });
    } catch (err) {
      warnings.push('社員_DB取得エラー: ' + err.message);
    }
  }

  // 本日の安全パトロール担当社員（安全パトロール年間予定_DB）
  const todayPatrolEmployeeIds = [];
  if (config.notionToken && config.patrolScheduleDataSourceId) {
    try {
      const todayJst = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
      const resolvedSchedule = resolveDataSourceId_(config, config.patrolScheduleDataSourceId);
      const schedulePages = queryAllNotionDataSource_(
        config,
        resolvedSchedule.dataSourceId,
        { property: '実施予定日', date: { equals: todayJst } },
        20
      );
      schedulePages.forEach(function (page) {
        const props = page.properties || {};
        const rels = (props['担当社員'] && Array.isArray(props['担当社員'].relation))
          ? props['担当社員'].relation
          : [];
        rels.forEach(function (r) {
          if (r && r.id && todayPatrolEmployeeIds.indexOf(r.id) === -1) {
            todayPatrolEmployeeIds.push(r.id);
          }
        });
      });
    } catch (err) {
      console.warn('安全パトロール年間予定_DB取得スキップ:', err.message);
    }
  }

  return {
    ok: true,
    sites: sites,
    employees: employees,
    todayPatrolEmployeeIds: todayPatrolEmployeeIds,
    warnings: warnings,
  };
}

/**
 * Notion データソース全件クエリ（2025-09-03 ページネーション対応）
 */
function queryAllNotionDataSource_(config, dataSourceId, filterObj, maxItems) {
  const path = '/data_sources/' + encodeURIComponent(dataSourceId) + '/query';
  const all = [];
  let startCursor = null;
  const limit = maxItems || 200;

  while (all.length < limit) {
    const payload = { page_size: 100 };
    if (filterObj) payload.filter = filterObj;
    if (startCursor) payload.start_cursor = startCursor;

    const json = notionRequest_(config, path, 'post', payload);
    const results = json.results || [];
    for (let i = 0; i < results.length; i++) {
      all.push(results[i]);
    }
    if (!json.has_more || !json.next_cursor) break;
    startCursor = json.next_cursor;
  }
  return all;
}

/**
 * Notionプロパティからプレーンテキスト抽出
 */
function extractNotionPlainText_(prop) {
  if (!prop) return '';
  if (prop.type === 'title' && Array.isArray(prop.title)) {
    return prop.title.map(function (t) { return t.plain_text || ''; }).join('').trim();
  }
  if (prop.type === 'rich_text' && Array.isArray(prop.rich_text)) {
    return prop.rich_text.map(function (t) { return t.plain_text || ''; }).join('').trim();
  }
  return '';
}

/**
 * Notion データソースクエリ共通ヘルパー
 */
function queryNotionDataSource_(config, dataSourceId, filterObj, pageSize) {
  const path = '/data_sources/' + encodeURIComponent(dataSourceId) + '/query';
  const payload = { page_size: pageSize || 10 };
  if (filterObj) {
    payload.filter = filterObj;
  }
  return notionRequest_(config, path, 'post', payload).results || [];
}

/**
 * 現場名から 現場_DB のページIDを自動検索
 */
function findNotionSitePageId_(config, siteName) {
  if (!config.siteDataSourceId || !siteName || siteName === '未指定現場') {
    return null;
  }
  try {
    const resolved = resolveDataSourceId_(config, config.siteDataSourceId);
    const keyword = String(siteName).trim();
    const results = queryNotionDataSource_(config, resolved.dataSourceId, {
      or: [
        { property: '工事名', title: { contains: keyword } },
        { property: '略称', rich_text: { contains: keyword } },
        { property: '工事番号', rich_text: { equals: keyword } },
      ],
    }, 5);
    return results.length > 0 ? results[0].id : null;
  } catch (err) {
    console.warn('現場_DB検索をスキップしました:', err.message);
    return null;
  }
}

/**
 * 撮影者名・参加者名から 社員_DB のページID配列を自動検索
 */
function findNotionEmployeePageIds_(config, nameInput) {
  if (!config.employeeDataSourceId || !nameInput) {
    return [];
  }
  let resolvedId;
  try {
    resolvedId = resolveDataSourceId_(config, config.employeeDataSourceId).dataSourceId;
  } catch (err) {
    console.warn('社員_DB解決をスキップしました:', err.message);
    return [];
  }

  const names = String(nameInput)
    .split(/[/／,、]/)
    .map(function (s) {
      return s.replace(/[（(][^）)]*[）)]/g, '').trim();
    })
    .filter(function (s) { return Boolean(s); });

  const matchedIds = [];
  names.forEach(function (name) {
    try {
      const compact = name.replace(/\s+/g, '');
      const results = queryNotionDataSource_(config, resolvedId, {
        or: [
          { property: '氏名', title: { contains: name } },
          { property: '氏名', title: { contains: compact } },
        ],
      }, 5);
      if (results.length > 0 && matchedIds.indexOf(results[0].id) === -1) {
        matchedIds.push(results[0].id);
      }
    } catch (err) {
      console.warn('社員_DB検索をスキップしました (' + name + '):', err.message);
    }
  });
  return matchedIds;
}

/**
 * Notion DBの既存プロパティ定義に合わせて安全にプロパティを組み立てる
 */
function buildAdaptiveNotionProperties_(dsMeta, titleValue, fields) {
  const dbProps = dsMeta.properties || {};
  const result = {};

  let titlePropName = null;
  Object.keys(dbProps).forEach(function (name) {
    if (dbProps[name] && dbProps[name].type === 'title') {
      titlePropName = name;
    }
  });
  if (titlePropName) {
    result[titlePropName] = {
      title: [{ text: { content: String(titleValue).slice(0, 180) } }],
    };
  }

  // リレーション列（現場 -> 現場_DB、担当者 -> 社員_DB）
  if (fields.sitePageId && dbProps['現場'] && dbProps['現場'].type === 'relation') {
    result['現場'] = {
      relation: [{ id: fields.sitePageId }],
    };
  }
  if (Array.isArray(fields.employeePageIds) && fields.employeePageIds.length > 0 && dbProps['担当者'] && dbProps['担当者'].type === 'relation') {
    result['担当者'] = {
      relation: fields.employeePageIds.map(function (id) { return { id: id }; }),
    };
  }

  if (fields.fileUploadId && dbProps['画像'] && dbProps['画像'].type === 'files') {
    result['画像'] = {
      files: [
        {
          type: 'file_upload',
          file_upload: { id: fields.fileUploadId },
          name: fields.fileName || 'snapshot.jpg',
        },
      ],
    };
  }

  const mappings = [
    { names: ['現場名', 'Site'], value: fields.siteName, types: ['rich_text', 'select'] },
    { names: ['記録日時', '日時', '日付', 'Date'], value: fields.timestampIso, types: ['date'] },
    { names: ['撮影者', '参加者', 'Author'], value: fields.authorName, types: ['rich_text', 'select'] },
    { names: ['種別', '区分', 'カテゴリ', 'Category'], value: fields.category, types: ['select', 'rich_text'] },
    { names: ['コメント', 'メモ', '内容', 'Memo'], value: fields.comment, types: ['rich_text'] },
    { names: ['画像URL', '証跡URL', 'Drive URL', 'URL'], value: fields.fileUrl, types: ['url', 'rich_text'] },
    { names: ['ルーム番号', 'RoomID'], value: fields.roomId, types: ['rich_text'] },
  ];

  mappings.forEach(function (map) {
    if (!map.value) return;
    for (let i = 0; i < map.names.length; i++) {
      const propName = map.names[i];
      const def = dbProps[propName];
      if (!def) continue;

      if (def.type === 'rich_text' && map.types.indexOf('rich_text') !== -1) {
        result[propName] = {
          rich_text: [{ text: { content: String(map.value).slice(0, 1900) } }],
        };
        break;
      }
      if (def.type === 'select' && map.types.indexOf('select') !== -1) {
        result[propName] = {
          select: { name: String(map.value).slice(0, 80) },
        };
        break;
      }
      if (def.type === 'date' && map.types.indexOf('date') !== -1) {
        result[propName] = {
          date: { start: String(map.value) },
        };
        break;
      }
      if (def.type === 'url' && map.types.indexOf('url') !== -1) {
        result[propName] = {
          url: String(map.value),
        };
        break;
      }
    }
  });

  return result;
}

/**
 * Notion File Upload API で画像バイナリを直接アップロード
 */
function uploadFileToNotion_(config, blob, fileName, mimeType) {
  const created = notionRequest_(config, '/file_uploads', 'post', {
    mode: 'single_part',
    filename: fileName,
    content_type: mimeType,
  });
  const fileUploadId = created && created.id ? created.id : '';
  if (!fileUploadId) {
    throw new Error('Notion file_upload ID の取得に失敗しました。');
  }

  const sendUrl = NOTION_API_BASE + '/file_uploads/' + encodeURIComponent(fileUploadId) + '/send';
  const sendRes = UrlFetchApp.fetch(sendUrl, {
    method: 'post',
    headers: {
      Authorization: 'Bearer ' + config.notionToken,
      'Notion-Version': NOTION_API_VERSION,
    },
    payload: {
      file: blob,
    },
    muteHttpExceptions: true,
  });
  const code = sendRes.getResponseCode();
  const text = sendRes.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Notionファイル送信失敗 HTTP ' + code + ': ' + text.slice(0, 240));
  }
  return fileUploadId;
}

/**
 * Notionへスナップショット証跡ページを作成（画像直接アップロード＋Driveリンク併記）
 */
function createNotionSnapshotPage_(config, data) {
  const resolved = resolveDataSourceId_(config, config.recordDataSourceId);
  const dsMeta = resolved.meta;
  const sitePageId = data.sitePageId || findNotionSitePageId_(config, data.siteName);
  const employeePageIds = data.employeePageId
    ? [data.employeePageId]
    : findNotionEmployeePageIds_(config, data.authorName);

  let fileUploadId = '';
  if (data.blob) {
    try {
      fileUploadId = uploadFileToNotion_(config, data.blob, data.fileName, data.mimeType || 'image/jpeg');
    } catch (uploadErr) {
      console.warn('Notion画像直接アップロードスキップ:', uploadErr.message);
    }
  }

  const titleText = '[' + data.category + '] ' + data.siteName + ' (' + data.timestampStr + ')';
  const properties = buildAdaptiveNotionProperties_(dsMeta, titleText, {
    siteName: data.siteName,
    sitePageId: sitePageId,
    timestampIso: data.timestampIso,
    authorName: data.authorName + '（' + data.authorRole + '）',
    employeePageIds: employeePageIds,
    category: data.category,
    comment: data.comment,
    fileUrl: data.fileUrl,
    fileUploadId: fileUploadId,
    fileName: data.fileName,
    roomId: data.roomId,
  });

  const children = [
    {
      object: 'block',
      type: 'callout',
      callout: {
        icon: { emoji: '📷' },
        rich_text: [
          {
            type: 'text',
            text: {
              content: '現場名: ' + data.siteName + ' / 撮影者: ' + data.authorName + '（' + data.authorRole + '） / 種別: ' + data.category,
            },
          },
        ],
      },
    },
    {
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [
          {
            type: 'text',
            text: {
              content: '撮影日時: ' + data.timestampStr + '\nルーム番号: ' + data.roomId + '\n指差しマーカー: ' + (data.hasPointer ? '焼き込みあり' : 'なし'),
            },
          },
        ],
      },
    },
    {
      object: 'block',
      type: 'heading_3',
      heading_3: {
        rich_text: [{ type: 'text', text: { content: 'コメント・指示事項' } }],
      },
    },
    {
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [{ type: 'text', text: { content: data.comment || '（コメントなし）' } }],
      },
    },
    {
      object: 'block',
      type: 'heading_3',
      heading_3: {
        rich_text: [{ type: 'text', text: { content: '証跡写真' } }],
      },
    },
  ];

  if (fileUploadId) {
    children.push({
      object: 'block',
      type: 'image',
      image: {
        type: 'file_upload',
        file_upload: { id: fileUploadId },
      },
    });
  }

  children.push({
    object: 'block',
    type: 'bookmark',
    bookmark: { url: data.fileUrl },
  });

  return postNotionPage_(config, resolved.dataSourceId, properties, children);
}

/**
 * NotionへAI議事録ページを作成
 */
function createNotionMinutesPage_(config, data) {
  const resolved = resolveDataSourceId_(config, config.recordDataSourceId);
  const dsMeta = resolved.meta;
  const sitePageId = data.sitePageId || findNotionSitePageId_(config, data.siteName);
  const employeePageIds = findNotionEmployeePageIds_(config, data.participants);
  const titleText = (data.purpose === 'patrol' ? '[AI議事録/安全パトロール] ' : '[AI議事録] ')
    + data.siteName + ' (' + data.timestampStr + ')';
  const properties = buildAdaptiveNotionProperties_(dsMeta, titleText, {
    siteName: data.siteName,
    sitePageId: sitePageId,
    timestampIso: data.timestampIso,
    authorName: data.participants,
    employeePageIds: employeePageIds,
    category: 'AI議事録',
    comment: data.summary.slice(0, 1500),
    roomId: data.roomId,
  });

  const children = [
    {
      object: 'block',
      type: 'callout',
      callout: {
        icon: { emoji: '📝' },
        rich_text: [
          {
            type: 'text',
            text: {
              content: '遠隔臨場 AI議事録 / 現場名: ' + data.siteName + ' / 参加者: ' + data.participants,
            },
          },
        ],
      },
    },
  ];

  splitTextChunks_(data.summary, 1800).forEach(function (chunk) {
    children.push({
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [{ type: 'text', text: { content: chunk } }],
      },
    });
  });

  if (data.transcript) {
    children.push({
      object: 'block',
      type: 'heading_3',
      heading_3: {
        rich_text: [{ type: 'text', text: { content: '音声メモ原文' } }],
      },
    });
    splitTextChunks_(data.transcript, 1800).slice(0, 10).forEach(function (chunk) {
      children.push({
        object: 'block',
        type: 'paragraph',
        paragraph: {
          rich_text: [{ type: 'text', text: { content: chunk } }],
        },
      });
    });
  }

  return postNotionPage_(config, resolved.dataSourceId, properties, children);
}

/**
 * Notionページ作成API呼び出し（2025-09-03 data_source_id 親指定）
 */
function postNotionPage_(config, dataSourceId, properties, children) {
  return notionRequest_(config, '/pages', 'post', {
    parent: { type: 'data_source_id', data_source_id: dataSourceId },
    properties: properties,
    children: children,
  });
}

/**
 * テキスト分割ヘルパー
 */
function splitTextChunks_(text, maxLen) {
  const str = String(text || '');
  const chunks = [];
  for (let i = 0; i < str.length; i += maxLen) {
    chunks.push(str.slice(i, i + maxLen));
  }
  return chunks.length ? chunks : [''];
}

/**
 * 文字列サニタイズ
 */
function sanitizeText_(str, maxLen) {
  return String(str || '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
}

/**
 * Driveファイル・フォルダ名サニタイズ
 */
function sanitizeFileName_(str) {
  const cleaned = String(str || '')
    .replace(/[\\/:*?"<>|#%\r\n\t]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 50);
  return cleaned || '未分類';
}

/**
 * 個人専用URLコンテキスト取得
 */
function handleGetPersonalContext_(config, payload, auth) {
  if (auth && auth.employee) {
    return {
      ok: true,
      employee: auth.employee,
    };
  }
  const empId = extractNotionId_(payload.empId || '');
  const empKey = String(payload.empKey || '').trim();
  if (empId && empKey && config.notionToken && config.employeeDataSourceId) {
    const profile = getVerifiedEmployeeProfile_(config, empId, empKey);
    if (profile) {
      return { ok: true, employee: profile };
    }
  }
  return { ok: true, employee: null };
}

/**
 * 待機中ルーム一覧ヘルパー（CacheService + LockService）
 */
function loadActiveRooms_() {
  const cache = CacheService.getScriptCache();
  try {
    const raw = cache.get(ACTIVE_ROOMS_CACHE_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    const now = Date.now();
    return Array.isArray(list)
      ? list.filter(function (r) { return r && r.roomId && (now - Number(r.updatedAt || 0) < ROOM_TTL_MS); })
      : [];
  } catch (_) {
    return [];
  }
}

function saveActiveRooms_(list) {
  const cache = CacheService.getScriptCache();
  cache.put(ACTIVE_ROOMS_CACHE_KEY, JSON.stringify(list), 3600);
}

function handleRegisterRoom_(payload, auth, config) {
  const roomId = sanitizeText_(payload.roomId || '', 60);
  if (!roomId) throw new Error('roomId が空です。');

  const rawVis = String(payload.visibility || 'site').trim();
  const visibility = (rawVis === 'person' || rawVis === 'all' || rawVis === 'private') ? rawVis : 'site';
  if (visibility === 'private') {
    return { ok: true, skipped: true };
  }

  const targetEmpId = extractNotionId_(payload.targetEmpId || '');
  const targetEmpName = sanitizeText_(payload.targetEmpName || '', 40);
  const hostEmpId = (auth && auth.employee && auth.employee.id) ? auth.employee.id : '';

  const now = Date.now();
  const timeStr = Utilities.formatDate(new Date(now), 'Asia/Tokyo', 'HH:mm');
  const record = {
    roomId: roomId,
    siteName: sanitizeText_(payload.siteName || '未指定現場', 80),
    sitePageId: sanitizeText_(payload.sitePageId || '', 64),
    hostName: sanitizeText_(payload.hostName || '山田太郎', 40),
    hostSide: payload.hostSide === 'office' ? 'office' : 'field',
    purpose: payload.purpose === 'patrol' ? 'patrol' : 'inspection',
    hostEmpId: hostEmpId,
    visibility: visibility,
    targetEmpId: targetEmpId,
    targetEmpName: targetEmpName,
    status: payload.status === 'connected' ? 'connected' : 'waiting',
    startedTimeStr: timeStr,
    updatedAt: now,
  };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const list = loadActiveRooms_().filter(function (r) { return r.roomId !== roomId; });
    list.unshift(record);
    saveActiveRooms_(list.slice(0, 30));
  } finally {
    lock.releaseLock();
  }

  let emailSentCount = 0;
  let emailWarning = '';
  if (Boolean(payload.notifyEmail) && (visibility === 'person' || visibility === 'site')) {
    try {
      emailSentCount = sendRoomInviteEmails_(config, record);
    } catch (mailErr) {
      console.warn('メール通知エラー:', mailErr);
      emailWarning = mailErr && mailErr.message ? mailErr.message : 'メール送信に失敗しました';
    }
  }

  return {
    ok: true,
    room: record,
    emailSentCount: emailSentCount,
    emailWarning: emailWarning,
  };
}

/**
 * ルーム作成時の対象者宛メール通知（社員_DBのE-Mail・個人専用URLを利用）
 */
function sendRoomInviteEmails_(config, record) {
  if (!config || !config.notionToken || !config.employeeDataSourceId) {
    return 0;
  }
  if (record.visibility === 'site' && !record.sitePageId) {
    return 0;
  }
  if (record.visibility === 'person' && !record.targetEmpId) {
    return 0;
  }

  const resolvedEmp = resolveDataSourceId_(config, config.employeeDataSourceId);
  const pages = queryAllNotionDataSource_(config, resolvedEmp.dataSourceId, null, 200);
  const joinSide = record.hostSide === 'office' ? 'field' : 'office';
  const rawGasUrl = config.gasWebappUrl || ScriptApp.getService().getUrl() || '';
  const gasUrl = rawGasUrl
    .replace(/^https:\/\/script\.google\.com\/a\/macros\/[^/]+\/s\//, 'https://script.google.com/macros/s/')
    .replace(/^https:\/\/script\.google\.com\/a\/[^/]+\/macros\/s\//, 'https://script.google.com/macros/s/');
  const baseUrl = config.frontendBaseUrl ? config.frontendBaseUrl.replace(/\/+$/, '') + '/' : '';

  let sentCount = 0;
  const sentEmails = {};

  pages.forEach(function (page) {
    const props = page.properties || {};
    if (record.visibility === 'person') {
      if (page.id !== record.targetEmpId) return;
    } else if (record.visibility === 'site') {
      if (record.hostEmpId && page.id === record.hostEmpId) return;
      const siteRels = (props['担当現場'] && Array.isArray(props['担当現場'].relation))
        ? props['担当現場'].relation.map(function (r) { return r.id; })
        : [];
      if (siteRels.indexOf(record.sitePageId) === -1) return;
    }

    const email = (props['E-Mail'] && props['E-Mail'].email) ? String(props['E-Mail'].email).trim() : '';
    if (!email || sentEmails[email]) return;
    sentEmails[email] = true;

    const empName = extractNotionPlainText_(props['氏名']) || '担当者';
    const personalUrl = (props['遠隔臨場アプリURL'] && props['遠隔臨場アプリURL'].url)
      ? String(props['遠隔臨場アプリURL'].url).trim()
      : '';

    let joinUrl = '';
    if (personalUrl) {
      const sep = personalUrl.indexOf('?') >= 0 ? '&' : '?';
      joinUrl = personalUrl
        + sep + 'room=' + encodeURIComponent(record.roomId)
        + '&site=' + encodeURIComponent(record.siteName)
        + '&side=' + encodeURIComponent(joinSide);
    } else if (baseUrl) {
      joinUrl = baseUrl
        + '?room=' + encodeURIComponent(record.roomId)
        + '&site=' + encodeURIComponent(record.siteName)
        + '&side=' + encodeURIComponent(joinSide)
        + (gasUrl && !/\/dev(?:\?|$)/.test(gasUrl) ? '&gas=' + encodeURIComponent(gasUrl) : '');
    }

    const sideLabel = record.hostSide === 'office' ? '会社・事務所' : '現場';
    const purposeTag = record.purpose === 'patrol' ? '【安全パトロール】' : '【遠隔臨場】';
    const subject = purposeTag + record.siteName + ' の呼び出し（' + record.hostName + '）';
    const bodyLines = [
      empName + ' 様',
      '',
      sideLabel + 'の ' + record.hostName + ' さんが遠隔臨場ルームを作成して待機しています。',
      '',
      '■ 現場名: ' + record.siteName,
      '■ 開始時刻: ' + record.startedTimeStr,
      '■ ルーム番号: ' + record.roomId,
    ];
    if (joinUrl) {
      bodyLines.push('', '▼ 下のURLからワンタップで参加できます', joinUrl);
    }
    bodyLines.push('', '※ このメールは遠隔臨場アシストから自動送信されています。');

    MailApp.sendEmail({
      to: email,
      subject: subject,
      body: bodyLines.join('\n'),
    });
    sentCount++;
  });

  return sentCount;
}

function handleUpdateRoomStatus_(payload) {
  const roomId = sanitizeText_(payload.roomId || '', 60);
  if (!roomId) return { ok: true };

  const status = payload.status === 'connected' ? 'connected' : 'waiting';
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const now = Date.now();
    const list = loadActiveRooms_().map(function (r) {
      if (r.roomId === roomId) {
        r.status = status;
        r.updatedAt = now;
      }
      return r;
    });
    saveActiveRooms_(list);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

function handleUnregisterRoom_(payload) {
  const roomId = sanitizeText_(payload.roomId || '', 60);
  if (!roomId) return { ok: true };

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const list = loadActiveRooms_().filter(function (r) { return r.roomId !== roomId; });
    saveActiveRooms_(list);
  } finally {
    lock.releaseLock();
  }
  return { ok: true };
}

function handleListRooms_(auth) {
  const viewerEmpId = (auth && auth.employee && auth.employee.id) ? auth.employee.id : '';
  const list = loadActiveRooms_().filter(function (r) {
    const vis = r.visibility || 'site';
    if (vis === 'private') return false;
    if (vis === 'person') {
      if (!viewerEmpId) return false;
      return r.targetEmpId === viewerEmpId || r.hostEmpId === viewerEmpId;
    }
    return true;
  });
  return {
    ok: true,
    rooms: list,
  };
}

function handleListRecords_(config, payload, auth) {
  if (!config.notionToken || !config.recordDataSourceId) {
    return { ok: true, records: [], warning: 'Notion記録DBが未設定です。' };
  }

  const resolved = resolveDataSourceId_(config, config.recordDataSourceId);
  const sorts = [{ property: '記録日時', direction: 'descending' }];
  const filterSiteId = extractNotionId_(payload.sitePageId || '');
  const personalSiteIds = (auth && auth.employee && Array.isArray(auth.employee.siteIds))
    ? auth.employee.siteIds
    : [];
  const scopeAll = payload.scope === 'all';

  let filter = null;
  if (filterSiteId) {
    filter = { property: '現場', relation: { contains: filterSiteId } };
  }

  const body = { page_size: 40, sorts: sorts };
  if (filter) body.filter = filter;

  const res = notionRequest_(config, '/data_sources/' + encodeURIComponent(resolved.dataSourceId) + '/query', 'post', body);
  const pages = Array.isArray(res.results) ? res.results : [];

  const records = [];
  pages.forEach(function (page) {
    const props = page.properties || {};
    const siteRelIds = (props['現場'] && Array.isArray(props['現場'].relation))
      ? props['現場'].relation.map(function (r) { return r.id; })
      : [];
    if (!filterSiteId && !scopeAll && personalSiteIds.length > 0) {
      const hasMatch = siteRelIds.some(function (id) { return personalSiteIds.indexOf(id) !== -1; });
      if (!hasMatch) return;
    }

    const title = extractNotionPlainText_(props['タイトル']) || '(無題)';
    const siteName = extractNotionPlainText_(props['現場名']) || '';
    const author = extractNotionPlainText_(props['撮影者']) || '';
    const comment = extractNotionPlainText_(props['コメント']) || '';
    const category = (props['種別'] && props['種別'].select && props['種別'].select.name)
      ? props['種別'].select.name
      : '';
    const dateStart = (props['記録日時'] && props['記録日時'].date && props['記録日時'].date.start)
      ? props['記録日時'].date.start
      : (page.created_time || '');
    const driveUrl = (props['画像URL'] && props['画像URL'].url) ? props['画像URL'].url : '';

    let imageUrl = '';
    const filesArr = (props['画像'] && Array.isArray(props['画像'].files)) ? props['画像'].files : [];
    if (filesArr.length > 0) {
      const f = filesArr[0];
      if (f.file && f.file.url) imageUrl = f.file.url;
      else if (f.external && f.external.url) imageUrl = f.external.url;
    }

    records.push({
      id: page.id,
      title: title,
      siteName: siteName,
      siteId: siteRelIds[0] || '',
      author: author,
      comment: comment,
      category: category,
      date: dateStart,
      imageUrl: imageUrl,
      driveUrl: driveUrl,
      notionUrl: page.url || '',
    });
  });

  return { ok: true, records: records.slice(0, 30) };
}

/**
 * 個人専用URL一括発行（GASエディタから手動実行）
 * 社員_DBで「遠隔臨場アプリ有効」がONの社員に個人専用URLとアクセスキーを発行します。
 */
function syncRinjoAccessMap() {
  const config = getConfig_();
  if (!config.notionToken || !config.employeeDataSourceId) {
    throw new Error('NOTION_TOKEN と EMPLOYEE_DATA_SOURCE_ID を設定してください。');
  }
  if (!config.frontendBaseUrl) {
    throw new Error('FRONTEND_BASE_URL（フロントエンド公開URL）をスクリプトプロパティに設定してください。');
  }

  const rawGasExecUrl = config.gasWebappUrl || ScriptApp.getService().getUrl() || '';
  const gasExecUrl = rawGasExecUrl
    .replace(/^https:\/\/script\.google\.com\/a\/macros\/[^/]+\/s\//, 'https://script.google.com/macros/s/')
    .replace(/^https:\/\/script\.google\.com\/a\/[^/]+\/macros\/s\//, 'https://script.google.com/macros/s/');
  if (!gasExecUrl || /\/dev(?:\?|$)/.test(gasExecUrl)) {
    throw new Error('GASエディタから実行すると /dev URL になるため、スクリプトプロパティ GAS_WEBAPP_URL に本番の /exec URL を設定してください。');
  }
  const baseUrl = config.frontendBaseUrl.replace(/\/+$/, '') + '/';
  const resolvedEmp = resolveDataSourceId_(config, config.employeeDataSourceId);
  const pages = queryAllNotionDataSource_(config, resolvedEmp.dataSourceId, null, 200);
  const nowIso = new Date().toISOString();

  let updatedCount = 0;
  pages.forEach(function (page) {
    const props = page.properties || {};
    const enabled = Boolean(props['遠隔臨場アプリ有効'] && props['遠隔臨場アプリ有効'].checkbox);
    if (!enabled) return;

    const empName = extractNotionPlainText_(props['氏名']) || '(名称未設定)';
    let key = extractNotionPlainText_(props['遠隔臨場アクセスキー']);
    if (!key) {
      key = Utilities.getUuid().replace(/-/g, '').slice(0, 24);
    }

    const personalUrl = baseUrl
      + '?emp=' + encodeURIComponent(page.id)
      + '&key=' + encodeURIComponent(key)
      + (gasExecUrl ? '&gas=' + encodeURIComponent(gasExecUrl) : '');

    const updateProps = {
      '遠隔臨場アクセスキー': { rich_text: [{ text: { content: key } }] },
      '遠隔臨場アプリURL': { url: personalUrl },
      '遠隔臨場発行日': { date: { start: nowIso } },
    };

    notionRequest_(config, '/pages/' + encodeURIComponent(page.id), 'patch', {
      properties: updateProps,
    });
    CacheService.getScriptCache().remove('RINJO_EMP_AUTH_' + page.id);
    updatedCount++;
    console.log('発行完了: ' + empName);
  });

  console.log('=== 遠隔臨場 個人専用URL発行完了: ' + updatedCount + '名 ===');
  return { ok: true, count: updatedCount };
}

/**
 * GASエディタから手動実行する接続診断関数
 */
function runDiagnostic() {
  const config = getConfig_();
  const result = handleTestConnection_(config);
  console.log('=== 遠隔臨場GASバックエンド診断結果 (v1.3.0) ===');
  console.log('API_ACCESS_TOKEN 設定: ' + (config.apiAccessToken ? '設定済み' : '未設定（認証なし）'));
  console.log('DRIVE_SHARE_ANYONE   : ' + String(config.driveShareAnyone));
  console.log('Drive      : ' + (result.checks.drive.ok ? '[OK] ' : '[NG] ') + result.checks.drive.message);
  console.log('Spreadsheet: ' + (result.checks.spreadsheet.ok ? '[OK] ' : '[--] ') + result.checks.spreadsheet.message);
  console.log('Notion     : ' + (result.checks.notion.ok ? '[OK] ' : '[--] ') + result.checks.notion.message);
  console.log('Gemini AI  : ' + (result.checks.gemini.ok ? '[OK] ' : '[--] ') + result.checks.gemini.message);
  console.log('Mail Quota : 残り ' + MailApp.getRemainingDailyQuota() + ' 通/日');
  return result;
}
