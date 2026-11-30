import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PlanPdfCategory } from '../src/shared/types';

export const MAX_PDF_BYTES = 15 * 1024 * 1024; // 15 MB

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
}

export function resolveS3Config(env: NodeJS.ProcessEnv = process.env): S3StorageConfig | null {
  const bucket = (env.S3_BUCKET || '').trim();
  const accessKeyId = (env.S3_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.S3_SECRET_ACCESS_KEY || '').trim();
  if (!bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }
  const region = (env.S3_REGION || 'auto').trim() || 'auto';
  const rawEndpoint = (env.S3_ENDPOINT || '').trim();
  const endpoint = rawEndpoint
    ? rawEndpoint.replace(/\/+$/, '')
    : `https://s3.${region === 'auto' ? 'us-east-1' : region}.amazonaws.com`;
  const forcePathStyle = (env.S3_FORCE_PATH_STYLE || 'true').toLowerCase() !== 'false';
  return {
    endpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle,
  };
}

export function sanitizeStorageSegment(value: string, fallback = 'item'): string {
  const clean = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 48);
  return clean || fallback;
}

export function buildPlanObjectKey(params: {
  projectId: string;
  category: PlanPdfCategory;
  referenceCode: string;
  version: string;
  uniqueSuffix?: string;
}): string {
  const proj = sanitizeStorageSegment(params.projectId, 'site');
  const cat = sanitizeStorageSegment(params.category, 'unifilaire');
  const ref = sanitizeStorageSegment(params.referenceCode, 'plan').toUpperCase();
  const ver = sanitizeStorageSegment(params.version, 'v1');
  const suffix = sanitizeStorageSegment(params.uniqueSuffix || crypto.randomBytes(4).toString('hex'), 'pdf');
  return `plans/${proj}/${cat}/${ref}_${ver}_${suffix}.pdf`;
}

export function validatePdfUpload(
  buffer: Buffer,
  fileName: string,
  mimeType?: string,
): { ok: true; sha256Hex: string; safeFileName: string } | { ok: false; reason: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return { ok: false, reason: 'Fichier PDF vide ou corrompu.' };
  }
  if (buffer.length > MAX_PDF_BYTES) {
    return { ok: false, reason: 'Le fichier PDF dépasse la taille maximale autorisée (15 Mo).' };
  }
  const magic = buffer.subarray(0, 5).toString('ascii');
  if (magic !== '%PDF-') {
    return { ok: false, reason: 'Format invalide : seul le format PDF authentique (%PDF-) est accepté.' };
  }
  if (mimeType && !mimeType.toLowerCase().includes('pdf') && mimeType !== 'application/octet-stream') {
    return { ok: false, reason: 'Type MIME invalide : veuillez sélectionner un document PDF.' };
  }

  const baseName = path.basename(fileName || 'plan.pdf');
  const safeBase = sanitizeStorageSegment(baseName.replace(/\.pdf$/i, ''), 'plan_technique');
  const sha256Hex = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    ok: true,
    sha256Hex,
    safeFileName: `${safeBase}.pdf`,
  };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeRfc3986Path(rawPath: string): string {
  return rawPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export interface SignedS3Request {
  url: string;
  headers: Record<string, string>;
}

/**
 * Generates AWS Signature Version 4 headers compatible with AWS S3, Cloudflare R2,
 * Google Cloud Storage XML API (S3 interoperability), MinIO, and Scaleway.
 */
export function signS3Request(params: {
  method: 'GET' | 'PUT' | 'DELETE';
  config: S3StorageConfig;
  objectKey: string;
  payload: Buffer;
  contentType?: string;
  now?: Date;
}): SignedS3Request {
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const endpointUrl = new URL(params.config.endpoint);
  const cleanKey = params.objectKey.replace(/^\/+/, '');

  let host: string;
  let canonicalUri: string;
  const basePath = endpointUrl.pathname.replace(/\/+$/, '');

  if (params.config.forcePathStyle) {
    host = endpointUrl.host;
    canonicalUri = encodeRfc3986Path(`${basePath}/${params.config.bucket}/${cleanKey}`);
  } else {
    host = `${params.config.bucket}.${endpointUrl.host}`;
    canonicalUri = encodeRfc3986Path(`${basePath}/${cleanKey}`);
  }

  const url = `${endpointUrl.protocol}//${host}${canonicalUri}`;
  const payloadHash = sha256Hex(params.payload);

  const canonicalHeadersMap: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) {
    canonicalHeadersMap['content-type'] = params.contentType;
  }

  const sortedKeys = Object.keys(canonicalHeadersMap).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${canonicalHeadersMap[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.config.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.config.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${params.config.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url,
    headers: {
      ...canonicalHeadersMap,
      Authorization: authorization,
    },
  };
}

export interface CloudStorageDriver {
  provider: 's3_compatible' | 'local_vault';
  bucketLabel: string;
  putPdf: (objectKey: string, data: Buffer) => Promise<void>;
  getPdf: (objectKey: string) => Promise<Buffer | null>;
  deletePdf: (objectKey: string) => Promise<void>;
}

/**
 * Confines an object key safely inside baseDir using trailing path.sep verification.
 */
export function resolveConfinedVaultPath(baseDir: string, objectKey: string): string {
  const normalizedBase = path.resolve(baseDir);
  const safeSegments = objectKey
    .split('/')
    .filter((s) => s.length > 0 && s !== '.' && s !== '..')
    .map((s) => sanitizeStorageSegment(s));
  const resolved = path.resolve(normalizedBase, ...safeSegments);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Chemin de stockage non autorisé.');
  }
  return resolved;
}

export function createCloudStorageDriver(options?: {
  vaultDir?: string | null;
  inMemoryOnly?: boolean;
  env?: NodeJS.ProcessEnv;
}): CloudStorageDriver {
  const s3Config = resolveS3Config(options?.env ?? process.env);

  if (s3Config) {
    return {
      provider: 's3_compatible',
      bucketLabel: s3Config.bucket,
      async putPdf(objectKey: string, data: Buffer): Promise<void> {
        const signed = signS3Request({
          method: 'PUT',
          config: s3Config,
          objectKey,
          payload: data,
          contentType: 'application/pdf',
        });
        const response = await fetch(signed.url, {
          method: 'PUT',
          headers: {
            ...signed.headers,
            'Content-Length': String(data.length),
          },
          body: new Uint8Array(data),
        });
        if (!response.ok) {
          const text = await response.text().catch(() => '');
          throw new Error(`Échec envoi bucket S3/R2 (${response.status}) : ${text.slice(0, 120)}`);
        }
      },
      async getPdf(objectKey: string): Promise<Buffer | null> {
        const signed = signS3Request({
          method: 'GET',
          config: s3Config,
          objectKey,
          payload: Buffer.alloc(0),
        });
        const response = await fetch(signed.url, {
          method: 'GET',
          headers: signed.headers,
        });
        if (response.status === 404) return null;
        if (!response.ok) {
          throw new Error(`Échec lecture bucket S3/R2 (${response.status})`);
        }
        const ab = await response.arrayBuffer();
        return Buffer.from(ab);
      },
      async deletePdf(objectKey: string): Promise<void> {
        const signed = signS3Request({
          method: 'DELETE',
          config: s3Config,
          objectKey,
          payload: Buffer.alloc(0),
        });
        const response = await fetch(signed.url, {
          method: 'DELETE',
          headers: signed.headers,
        });
        if (!response.ok && response.status !== 404) {
          throw new Error(`Échec suppression bucket S3/R2 (${response.status})`);
        }
      },
    };
  }

  // Fallback for in-memory test servers
  if (options?.inMemoryOnly) {
    const memStore = new Map<string, Buffer>();
    return {
      provider: 'local_vault',
      bucketLabel: 'coffre-memoire-test',
      async putPdf(objectKey: string, data: Buffer): Promise<void> {
        memStore.set(objectKey, Buffer.from(data));
      },
      async getPdf(objectKey: string): Promise<Buffer | null> {
        const found = memStore.get(objectKey);
        return found ? Buffer.from(found) : null;
      },
      async deletePdf(objectKey: string): Promise<void> {
        memStore.delete(objectKey);
      },
    };
  }

  // Confined local server vault fallback when S3/R2/GCS env vars are not yet configured
  const vaultDir = path.resolve(options?.vaultDir || path.join(process.cwd(), 'data', 'cloud_vault'));
  fs.mkdirSync(vaultDir, { recursive: true });

  return {
    provider: 'local_vault',
    bucketLabel: 'coffre-serveur-local',
    async putPdf(objectKey: string, data: Buffer): Promise<void> {
      const target = resolveConfinedVaultPath(vaultDir, objectKey);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
    },
    async getPdf(objectKey: string): Promise<Buffer | null> {
      const target = resolveConfinedVaultPath(vaultDir, objectKey);
      if (!fs.existsSync(target)) return null;
      return fs.readFileSync(target);
    },
    async deletePdf(objectKey: string): Promise<void> {
      const target = resolveConfinedVaultPath(vaultDir, objectKey);
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    },
  };
}

/**
 * Generates a compact, genuine valid PDF 1.4 binary for seeded sample technical plans
 * so seeded plans can be previewed and downloaded immediately without external files.
 */
export function buildSamplePlanPdfBuffer(params: {
  referenceCode: string;
  title: string;
  projectName: string;
  categoryLabel: string;
  authorName: string;
}): Buffer {
  const escPdf = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[()\\]/g, '')
      .slice(0, 72);

  const lines = [
    'BT',
    '/F1 15 Tf',
    '50 770 Td',
    `(GFN ENERGIES SARL - ${escPdf(params.categoryLabel)}) Tj`,
    '0 -26 Td',
    '/F1 12 Tf',
    `(${escPdf(params.referenceCode)} - ${escPdf(params.title)}) Tj`,
    '0 -22 Td',
    '/F1 10 Tf',
    `(Chantier : ${escPdf(params.projectName)}) Tj`,
    '0 -18 Td',
    `(Diffuse par : ${escPdf(params.authorName)} - Document de reference chantier) Tj`,
    '0 -30 Td',
    '(Plan technique officiel mis a disposition des equipes terrain, chef de chantier et direction.) Tj',
    'ET',
  ].join('\n');

  const objects: string[] = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
  );
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push(`5 0 obj\n<< /Length ${Buffer.byteLength(lines, 'ascii')} >>\nstream\n${lines}\nendstream\nendobj\n`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}
