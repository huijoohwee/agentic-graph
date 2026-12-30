import crypto from "node:crypto";
import { buildDeckFile } from "./export-deck.js";
import { describeGoogleAuth, resolveGoogleAccessToken } from "./export-provider-auth.js";
import {
  deleteProviderResource,
  ExportProviderError,
  requestProviderJson,
} from "./export-provider-http.js";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const SHEETS_API = "https://sheets.googleapis.com/v4";
const SLIDES_API = "https://slides.googleapis.com/v1";
const GOOGLE_MIME_TYPES = Object.freeze({
  spreadsheet: "application/vnd.google-apps.spreadsheet",
  slides: "application/vnd.google-apps.presentation",
});
/** Drive accepts file data and metadata in one request only up to this size. */
const MAX_DECK_UPLOAD_BYTES = 5 * 1024 * 1024;

const loadOfficeRuntime = () => import("../grph-shared/dist/office/markdownOfficeArtifacts.js");

const normalizeTitle = (artifact, kind) => {
  const suffix = kind === "spreadsheet" ? "Financial Model" : "Slide Deck";
  return `${String(artifact.title || "agentic-graph Export").trim()} — ${suffix}`.slice(0, 200);
};

const escapeDriveQueryValue = (value) => String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

const buildDriveIdentity = (identity) => (
  crypto.createHash("sha256").update(String(identity)).digest("hex").slice(0, 48)
);

const buildDriveQueryUrl = ({ identityKey, mimeType, folderId }) => {
  const clauses = [
    "trashed = false",
    `mimeType = '${escapeDriveQueryValue(mimeType)}'`,
    `appProperties has { key='agenticGraphIdentity' and value='${escapeDriveQueryValue(identityKey)}' }`,
  ];
  if (folderId) clauses.push(`'${escapeDriveQueryValue(folderId)}' in parents`);
  const query = new URLSearchParams({
    q: clauses.join(" and "),
    spaces: "drive",
    pageSize: "2",
    fields: "files(id,name,mimeType,webViewLink,trashed,appProperties)",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  return `${DRIVE_API}/files?${query.toString()}`;
};

const getDriveFile = async ({ fileId, accessToken, fetchImpl }) => requestProviderJson({
  fetchImpl,
  provider: "google",
  url: `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,webViewLink,trashed,appProperties`,
  accessToken,
});

const driveFileMatchesIdentity = ({ file, identityKey, mimeType }) => (
  Boolean(file?.id)
  && !file.trashed
  && file.mimeType === mimeType
  && file.appProperties?.agenticGraphIdentity === identityKey
);

const findDriveFile = async ({ identityKey, mimeType, folderId, accessToken, fetchImpl }) => {
  const payload = await requestProviderJson({
    fetchImpl,
    provider: "google",
    url: buildDriveQueryUrl({ identityKey, mimeType, folderId }),
    accessToken,
  });
  const files = Array.isArray(payload.files) ? payload.files.filter((file) => !file.trashed) : [];
  if (files.length > 1) {
    throw new ExportProviderError("Google Drive contains duplicate files for the export identity", {
      code: "PROVIDER_IDENTITY_CONFLICT",
      provider: "google",
    });
  }
  if (files[0] && !driveFileMatchesIdentity({ file: files[0], identityKey, mimeType })) {
    throw new ExportProviderError("Google Drive identity lookup returned a mismatched file", {
      code: "PROVIDER_IDENTITY_CONFLICT",
      provider: "google",
    });
  }
  return files[0] || null;
};

const resolveExistingDriveFile = async ({
  existing,
  identityKey,
  mimeType,
  folderId,
  accessToken,
  fetchImpl,
}) => {
  if (existing?.external_id) {
    try {
      const file = await getDriveFile({ fileId: existing.external_id, accessToken, fetchImpl });
      if (driveFileMatchesIdentity({ file, identityKey, mimeType })) return { file, apiCalls: 1 };
    } catch (error) {
      if (!(error instanceof ExportProviderError) || error.status !== 404) throw error;
    }
    return {
      file: await findDriveFile({ identityKey, mimeType, folderId, accessToken, fetchImpl }),
      apiCalls: 2,
    };
  }
  return {
    file: await findDriveFile({ identityKey, mimeType, folderId, accessToken, fetchImpl }),
    apiCalls: 1,
  };
};

const createDriveFile = async ({
  title,
  identityKey,
  mimeType,
  folderId,
  accessToken,
  fetchImpl,
}) => requestProviderJson({
  fetchImpl,
  provider: "google",
  url: `${DRIVE_API}/files?supportsAllDrives=true&fields=id,name,mimeType,webViewLink,trashed,appProperties`,
  method: "POST",
  accessToken,
  body: {
    name: title,
    mimeType,
    appProperties: { agenticGraphIdentity: identityKey },
    ...(folderId ? { parents: [folderId] } : {}),
  },
});

const updateDriveFileName = async ({ fileId, title, accessToken, fetchImpl }) => requestProviderJson({
  fetchImpl,
  provider: "google",
  url: `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=id,name,mimeType,webViewLink,trashed,appProperties`,
  method: "PATCH",
  accessToken,
  body: { name: title },
});

const parseNumericCell = (source) => {
  const value = String(source ?? "").trim();
  if (/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) {
    return { userEnteredValue: { numberValue: Number(value.replace(/,/g, "")) } };
  }
  const percent = value.match(/^(-?(?:\d+|\d*\.\d+))%$/);
  if (percent) {
    return {
      userEnteredValue: { numberValue: Number(percent[1]) / 100 },
      userEnteredFormat: { numberFormat: { type: "PERCENT", pattern: "0.00%" } },
    };
  }
  const currency = value.match(/^(RM|MYR|USD|SGD|\$)\s*(-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?)$/i);
  if (currency) {
    return {
      userEnteredValue: { numberValue: Number(currency[2].replace(/,/g, "")) },
      userEnteredFormat: {
        numberFormat: { type: "CURRENCY", pattern: `${currency[1].toUpperCase()} #,##0.00` },
      },
    };
  }
  return { userEnteredValue: { stringValue: value } };
};

const buildSheetRows = (table) => {
  const values = [table.columns, ...table.rows];
  return values.map((row, rowIndex) => ({
    values: row.map((cell) => ({
      ...parseNumericCell(cell),
      ...(rowIndex === 0
        ? { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.88, green: 0.94, blue: 1 } } }
        : {}),
    })),
  }));
};

const updateSpreadsheet = async ({ fileId, title, markdown, accessToken, fetchImpl, officeRuntime }) => {
  const table = officeRuntime.parseBoundedMarkdownPipeTable(markdown);
  if (!table?.columns?.length) {
    throw new ExportProviderError("Spreadsheet export requires a Markdown pipe table", {
      code: "ARTIFACT_CONTENT_INVALID",
      provider: "google",
    });
  }
  const metadata = await requestProviderJson({
    fetchImpl,
    provider: "google",
    url: `${SHEETS_API}/spreadsheets/${encodeURIComponent(fileId)}?fields=sheets(properties(sheetId,title,gridProperties))`,
    accessToken,
  });
  const sheet = metadata?.sheets?.[0]?.properties;
  if (!Number.isInteger(sheet?.sheetId)) {
    throw new ExportProviderError("Google spreadsheet did not expose a writable sheet", {
      code: "PROVIDER_INVALID_RESPONSE",
      provider: "google",
    });
  }
  const rowCount = Math.max(Number(sheet.gridProperties?.rowCount || 0), table.rows.length + 1, 2);
  const columnCount = Math.max(Number(sheet.gridProperties?.columnCount || 0), table.columns.length, 1);
  await requestProviderJson({
    fetchImpl,
    provider: "google",
    url: `${SHEETS_API}/spreadsheets/${encodeURIComponent(fileId)}:batchUpdate`,
    method: "POST",
    accessToken,
    body: {
      requests: [
        {
          updateSpreadsheetProperties: {
            properties: { title },
            fields: "title",
          },
        },
        {
          updateSheetProperties: {
            properties: {
              sheetId: sheet.sheetId,
              gridProperties: { rowCount, columnCount, frozenRowCount: 1 },
            },
            fields: "gridProperties.rowCount,gridProperties.columnCount,gridProperties.frozenRowCount",
          },
        },
        {
          updateCells: {
            range: { sheetId: sheet.sheetId },
            fields: "userEnteredValue,userEnteredFormat",
          },
        },
        {
          updateCells: {
            start: { sheetId: sheet.sheetId, rowIndex: 0, columnIndex: 0 },
            rows: buildSheetRows(table),
            fields: "userEnteredValue,userEnteredFormat",
          },
        },
        {
          autoResizeDimensions: {
            dimensions: {
              sheetId: sheet.sheetId,
              dimension: "COLUMNS",
              startIndex: 0,
              endIndex: table.columns.length,
            },
          },
        },
      ],
    },
  });
  return 2;
};

const buildDeckUpload = ({ metadata, deck }) => {
  const boundary = `agentic-graph-${crypto.randomUUID()}`;
  const encoder = new TextEncoder();
  const head = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${deck.mimeType}\r\n\r\n`,
  );
  const tail = encoder.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + deck.bytes.length + tail.length);
  body.set(head, 0);
  body.set(deck.bytes, head.length);
  body.set(tail, head.length + deck.bytes.length);
  return { body, headers: { "Content-Type": `multipart/related; boundary=${boundary}` } };
};

/** Upload the PowerPoint file and let Drive convert it, so both providers show the same deck. */
const uploadPresentation = async ({ fileId, title, identityKey, folderId, deck, accessToken, fetchImpl }) => {
  const metadata = {
    name: title,
    mimeType: GOOGLE_MIME_TYPES.slides,
    ...(fileId ? {} : { appProperties: { agenticGraphIdentity: identityKey }, ...(folderId ? { parents: [folderId] } : {}) }),
  };
  return requestProviderJson({
    fetchImpl,
    provider: "google",
    url: `${DRIVE_UPLOAD_API}/files${fileId ? `/${encodeURIComponent(fileId)}` : ""}?uploadType=multipart&supportsAllDrives=true&fields=id,name,mimeType,webViewLink,trashed,appProperties`,
    method: fileId ? "PATCH" : "POST",
    accessToken,
    ...buildDeckUpload({ metadata, deck }),
  });
};

/** A conversion that quietly kept the old content must not be reported as a success. */
const verifyPresentation = async ({ fileId, slideCount, accessToken, fetchImpl }) => {
  const presentation = await requestProviderJson({
    fetchImpl,
    provider: "google",
    url: `${SLIDES_API}/presentations/${encodeURIComponent(fileId)}?fields=slides(objectId)`,
    accessToken,
  });
  if (!Array.isArray(presentation.slides) || presentation.slides.length !== slideCount) {
    throw new ExportProviderError("Google Slides read-back did not show the uploaded slides", {
      code: "PROVIDER_VERIFY_FAILED",
      provider: "google",
    });
  }
};

export const isGoogleExportConfigured = (env = process.env) => describeGoogleAuth(env).configured;

export const publishGoogleArtifact = async ({
  artifact,
  kind,
  identity,
  existing = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
  officeRuntime: suppliedOfficeRuntime,
  presentationRuntime,
  resolveAccessToken = resolveGoogleAccessToken,
}) => {
  const accessToken = await resolveAccessToken({ env, fetchImpl });
  const folderId = String(
    env.AGENTIC_OS_GOOGLE_SHARED_DRIVE_FOLDER_ID
    || env.AGENTIC_OS_GOOGLE_DRIVE_FOLDER_ID
    || "",
  ).trim();
  const mimeType = GOOGLE_MIME_TYPES[kind];
  const identityKey = buildDriveIdentity(identity);
  const title = normalizeTitle(artifact, kind);
  const deck = kind === "slides"
    ? await buildDeckFile({ artifact, title: String(artifact.title || "").trim(), provider: "google", runtime: presentationRuntime })
    : null;
  if (deck && deck.bytes.byteLength > MAX_DECK_UPLOAD_BYTES) {
    throw new ExportProviderError("The deck is larger than the 5 MB Google upload limit. Use smaller media, or export it as a file", {
      code: "ARTIFACT_CONTENT_INVALID",
      provider: "google",
    });
  }
  const resolved = await resolveExistingDriveFile({
    existing,
    identityKey,
    mimeType,
    folderId,
    accessToken,
    fetchImpl,
  });
  const created = !resolved.file;
  let file = resolved.file;
  let apiCalls = resolved.apiCalls;

  try {
    if (deck) {
      const uploaded = await uploadPresentation({
        fileId: file?.id, title, identityKey, folderId, deck, accessToken, fetchImpl,
      });
      apiCalls += 1;
      if (!uploaded?.id || (file && uploaded.id !== file.id)) {
        throw new ExportProviderError("Google Drive upload did not return the expected file", {
          code: "PROVIDER_INVALID_RESPONSE",
          provider: "google",
        });
      }
      file = uploaded;
      await verifyPresentation({ fileId: file.id, slideCount: deck.slideCount, accessToken, fetchImpl });
      apiCalls += 1;
    } else {
      if (!file) {
        file = await createDriveFile({ title, identityKey, mimeType, folderId, accessToken, fetchImpl });
        apiCalls += 1;
      } else if (file.name !== title) {
        await updateDriveFileName({ fileId: file.id, title, accessToken, fetchImpl });
        apiCalls += 1;
      }
      apiCalls += await updateSpreadsheet({
        fileId: file.id,
        title,
        markdown: String(artifact.body || artifact.markdown || ""),
        accessToken,
        fetchImpl,
        officeRuntime: suppliedOfficeRuntime || await loadOfficeRuntime(),
      });
    }
    const verified = await getDriveFile({ fileId: file.id, accessToken, fetchImpl });
    apiCalls += 1;
    if (
      !driveFileMatchesIdentity({ file: verified, identityKey, mimeType })
      || verified.name !== title
    ) {
      throw new ExportProviderError("Google Drive read-back did not match the requested artifact", {
        code: "PROVIDER_VERIFY_FAILED",
        provider: "google",
      });
    }
    const url = verified.webViewLink
      || `https://drive.google.com/open?id=${encodeURIComponent(verified.id)}`;
    return {
      provider: "google",
      externalId: verified.id,
      url,
      mimeType,
      created,
      apiCalls,
      findings: deck?.findings ?? [],
      cleanup: created
        ? () => deleteProviderResource({
          fetchImpl,
          provider: "google",
          url: `${DRIVE_API}/files/${encodeURIComponent(verified.id)}?supportsAllDrives=true`,
          accessToken,
        })
        : null,
    };
  } catch (error) {
    if (created && file?.id) {
      await deleteProviderResource({
        fetchImpl,
        provider: "google",
        url: `${DRIVE_API}/files/${encodeURIComponent(file.id)}?supportsAllDrives=true`,
        accessToken,
      });
    }
    throw error;
  }
};
