/**
 * 建設現場向け「遠隔臨場・リモート指差し・証跡自動保存」Webアプリ
 * バックエンド API (Google Apps Script)
 *
 * 必須・任意のスクリプトプロパティ（プロジェクトの設定 > スクリプト プロパティ）:
 * - DRIVE_ROOT_FOLDER_ID : [必須] 証拠写真を保存するGoogle Drive親フォルダID
 * - API_ACCESS_TOKEN     : [推奨] フロントエンドからのアクセス認証用パスコード
 * - DRIVE_SHARE_ANYONE   : [任意] "true" で保存ファイルにリンク閲覧権限を付与（デフォルト: false）
 * - SPREADSHEET_ID       : [任意] 臨場記録・議事録を保存するスプレッドシートID
 * - NOTION_TOKEN         : [任意] Notion Integration Token
 * - NOTION_DATABASE_ID   : [任意] 臨場記録を保存するNotionデータベースID
 * - SITE_DATABASE_ID     : [任意] 「現場」リレーション自動紐づけ用の現場_DB ID
 * - EMPLOYEE_DATABASE_ID : [任意] 「担当者」リレーション自動紐づけ用の社員_DB ID
 * - GEMINI_API_KEY       : [任意] AI議事録要約用のGemini APIキー
 * - GEMINI_MODEL         : [任意] 使用するGeminiモデル名（例: gemini-2.5-flash）
 */

const NOTION_API_VERSION = '2022-06-28';
const SHEET_NAME_SNAPSHOTS = '臨場記録';
const SHEET_NAME_MINUTES = 'AI議事録';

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
 * NotionのURLまたはIDから32桁IDを抽出
 */
function extractNotionId_(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const clean = s.split('?')[0];
  const hexMatch = clean.match(/([0-9a-fA-F]{32}|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/);
  return hexMatch ? hexMatch[1] : s;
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
    notionDatabaseId: extractNotionId_(props.getProperty('NOTION_DATABASE_ID')),
    siteDatabaseId: extractNotionId_(props.getProperty('SITE_DATABASE_ID')),
    employeeDatabaseId: extractNotionId_(props.getProperty('EMPLOYEE_DATABASE_ID')),
    geminiApiKey: (props.getProperty('GEMINI_API_KEY') || '').trim(),
    geminiModel: (props.getProperty('GEMINI_MODEL') || '').trim(),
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
 * アクセストークン検証
 */
function verifyAccessToken_(config, providedToken) {
  if (!config.apiAccessToken) {
    return true;
  }
  const input = String(providedToken || '').trim();
  if (!input || input.length !== config.apiAccessToken.length) {
    return false;
  }
  // 定数時間風の比較
  let diff = 0;
  for (let i = 0; i < input.length; i++) {
    diff |= input.charCodeAt(i) ^ config.apiAccessToken.charCodeAt(i);
  }
  return diff === 0;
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
      timestamp: new Date().toISOString(),
      configured: {
        drive: Boolean(config.driveRootFolderId),
        spreadsheet: Boolean(config.spreadsheetId),
        notion: Boolean(config.notionToken && config.notionDatabaseId),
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
    if (!verifyAccessToken_(config, payload.token)) {
      return createJsonResponse_({
        ok: false,
        code: 'UNAUTHORIZED',
        error: 'パスコード（APIアクセストークン）が一致しません。設定画面を確認してください。',
      });
    }

    const action = String(payload.action || '').trim();
    switch (action) {
      case 'test_connection':
        return createJsonResponse_(handleTestConnection_(config));

      case 'get_master_options':
        return createJsonResponse_(handleGetMasterOptions_(config));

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

  if (config.notionToken && config.notionDatabaseId) {
    try {
      const db = fetchNotionDatabase_(config, config.notionDatabaseId);
      const dbTitle = (db.title || []).map(function (t) { return t.plain_text; }).join('') || '名称未設定DB';
      let extra = '';
      if (config.siteDatabaseId) {
        const siteDb = fetchNotionDatabase_(config, config.siteDatabaseId);
        const siteTitle = (siteDb.title || []).map(function (t) { return t.plain_text; }).join('') || '現場_DB';
        extra += ' / 現場紐づけ: ' + siteTitle;
      }
      if (config.employeeDatabaseId) {
        const empDb = fetchNotionDatabase_(config, config.employeeDatabaseId);
        const empTitle = (empDb.title || []).map(function (t) { return t.plain_text; }).join('') || '社員_DB';
        extra += ' / 担当者紐づけ: ' + empTitle;
      }
      checks.notion = { ok: true, message: '接続OK（DB名: ' + dbTitle + extra + '）' };
    } catch (err) {
      checks.notion = { ok: false, message: 'Notion接続エラー: ' + err.message };
    }
  } else if (config.notionToken || config.notionDatabaseId) {
    checks.notion = { ok: false, message: 'NOTION_TOKEN と NOTION_DATABASE_ID の両方が必要です。' };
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
  if (config.notionToken && config.notionDatabaseId) {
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
  if (config.notionToken && config.notionDatabaseId) {
    try {
      const notionRes = createNotionMinutesPage_(config, {
        timestampIso: now.toISOString(),
        timestampStr: timestampStr,
        roomId: roomId,
        siteName: siteName,
        sitePageId: sitePageId,
        participants: participants,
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
 * Gemini API 呼び出し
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

  const res = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(reqBody),
    muteHttpExceptions: true,
  });

  const code = res.getResponseCode();
  const bodyText = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Gemini APIエラー (HTTP ' + code + '): ' + bodyText.slice(0, 300));
  }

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
 * スプレッドシート（臨場記録シート）追記
 */
function appendSnapshotToSheet_(spreadsheetId, rowValues) {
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
  sheet.appendRow(rowValues);
}

/**
 * スプレッドシート（AI議事録シート）追記
 */
function appendMinutesToSheet_(spreadsheetId, rowValues) {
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
  sheet.appendRow(rowValues);
}

/**
 * Notion DBスキーマ取得
 */
function fetchNotionDatabase_(config, databaseId) {
  const targetId = databaseId || config.notionDatabaseId;
  const url = 'https://api.notion.com/v1/databases/' + encodeURIComponent(targetId);
  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: {
      Authorization: 'Bearer ' + config.notionToken,
      'Notion-Version': NOTION_API_VERSION,
    },
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('HTTP ' + code + ': ' + text.slice(0, 250));
  }
  return JSON.parse(text);
}

/**
 * 現場_DB・社員_DBからフロントエンド用選択肢を取得
 */
function handleGetMasterOptions_(config) {
  const sites = [];
  const employees = [];
  const warnings = [];

  if (config.notionToken && config.siteDatabaseId) {
    try {
      const pages = queryAllNotionDatabase_(config, config.siteDatabaseId, null, 200);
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

  if (config.notionToken && config.employeeDatabaseId) {
    try {
      const pages = queryAllNotionDatabase_(config, config.employeeDatabaseId, null, 200);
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

  return {
    ok: true,
    sites: sites,
    employees: employees,
    warnings: warnings,
  };
}

/**
 * Notion DB全件クエリ（ページネーション対応）
 */
function queryAllNotionDatabase_(config, databaseId, filterObj, maxItems) {
  const url = 'https://api.notion.com/v1/databases/' + encodeURIComponent(databaseId) + '/query';
  const all = [];
  let startCursor = null;
  const limit = maxItems || 200;

  while (all.length < limit) {
    const payload = { page_size: 100 };
    if (filterObj) payload.filter = filterObj;
    if (startCursor) payload.start_cursor = startCursor;

    const res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        Authorization: 'Bearer ' + config.notionToken,
        'Notion-Version': NOTION_API_VERSION,
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    const text = res.getContentText();
    if (code < 200 || code >= 300) {
      throw new Error('Query HTTP ' + code + ': ' + text.slice(0, 250));
    }
    const json = JSON.parse(text);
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
 * Notion DBクエリ共通ヘルパー
 */
function queryNotionDatabase_(config, databaseId, filterObj, pageSize) {
  const url = 'https://api.notion.com/v1/databases/' + encodeURIComponent(databaseId) + '/query';
  const payload = { page_size: pageSize || 10 };
  if (filterObj) {
    payload.filter = filterObj;
  }
  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + config.notionToken,
      'Notion-Version': NOTION_API_VERSION,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Query HTTP ' + code + ': ' + text.slice(0, 250));
  }
  return JSON.parse(text).results || [];
}

/**
 * 現場名から 現場_DB のページIDを自動検索
 */
function findNotionSitePageId_(config, siteName) {
  if (!config.siteDatabaseId || !siteName || siteName === '未指定現場') {
    return null;
  }
  try {
    const keyword = String(siteName).trim();
    const results = queryNotionDatabase_(config, config.siteDatabaseId, {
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
  if (!config.employeeDatabaseId || !nameInput) {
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
      const results = queryNotionDatabase_(config, config.employeeDatabaseId, {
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
function buildAdaptiveNotionProperties_(dbMeta, titleValue, fields) {
  const dbProps = dbMeta.properties || {};
  const result = {};

  // タイトルプロパティを必ず特定してセット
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

  // 任意プロパティの候補マッピング（DBに存在する列のみ設定）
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
 * Notionへスナップショット証跡ページを作成
 */
function createNotionSnapshotPage_(config, data) {
  const dbMeta = fetchNotionDatabase_(config, config.notionDatabaseId);
  const sitePageId = data.sitePageId || findNotionSitePageId_(config, data.siteName);
  const employeePageIds = data.employeePageId
    ? [data.employeePageId]
    : findNotionEmployeePageIds_(config, data.authorName);
  const titleText = '[' + data.category + '] ' + data.siteName + ' (' + data.timestampStr + ')';
  const properties = buildAdaptiveNotionProperties_(dbMeta, titleText, {
    siteName: data.siteName,
    sitePageId: sitePageId,
    timestampIso: data.timestampIso,
    authorName: data.authorName + '（' + data.authorRole + '）',
    employeePageIds: employeePageIds,
    category: data.category,
    comment: data.comment,
    fileUrl: data.fileUrl,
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
        rich_text: [{ type: 'text', text: { content: 'Google Drive 証跡写真' } }],
      },
    },
    {
      object: 'block',
      type: 'bookmark',
      bookmark: { url: data.fileUrl },
    },
  ];

  return postNotionPage_(config, properties, children);
}

/**
 * NotionへAI議事録ページを作成
 */
function createNotionMinutesPage_(config, data) {
  const dbMeta = fetchNotionDatabase_(config, config.notionDatabaseId);
  const sitePageId = data.sitePageId || findNotionSitePageId_(config, data.siteName);
  const employeePageIds = findNotionEmployeePageIds_(config, data.participants);
  const titleText = '[AI議事録] ' + data.siteName + ' (' + data.timestampStr + ')';
  const properties = buildAdaptiveNotionProperties_(dbMeta, titleText, {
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

  // 要約本文を段落分割して追加（Notion 1ブロック2000文字制限対策）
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

  return postNotionPage_(config, properties, children);
}

/**
 * Notionページ作成API呼び出し
 */
function postNotionPage_(config, properties, children) {
  const res = UrlFetchApp.fetch('https://api.notion.com/v1/pages', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + config.notionToken,
      'Notion-Version': NOTION_API_VERSION,
    },
    payload: JSON.stringify({
      parent: { database_id: config.notionDatabaseId },
      properties: properties,
      children: children,
    }),
    muteHttpExceptions: true,
  });

  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Notion APIエラー (HTTP ' + code + '): ' + text.slice(0, 300));
  }
  return JSON.parse(text);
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
 * GASエディタから手動実行する接続診断関数
 */
function runDiagnostic() {
  const config = getConfig_();
  const result = handleTestConnection_(config);
  console.log('=== 遠隔臨場GASバックエンド診断結果 ===');
  console.log('API_ACCESS_TOKEN 設定: ' + (config.apiAccessToken ? '設定済み' : '未設定（認証なし）'));
  console.log('DRIVE_SHARE_ANYONE   : ' + String(config.driveShareAnyone));
  console.log('Drive      : ' + (result.checks.drive.ok ? '[OK] ' : '[NG] ') + result.checks.drive.message);
  console.log('Spreadsheet: ' + (result.checks.spreadsheet.ok ? '[OK] ' : '[--] ') + result.checks.spreadsheet.message);
  console.log('Notion     : ' + (result.checks.notion.ok ? '[OK] ' : '[--] ') + result.checks.notion.message);
  console.log('Gemini AI  : ' + (result.checks.gemini.ok ? '[OK] ' : '[--] ') + result.checks.gemini.message);
  return result;
}
