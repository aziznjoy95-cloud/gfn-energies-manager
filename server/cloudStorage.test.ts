import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlanObjectKey,
  buildSamplePlanPdfBuffer,
  createCloudStorageDriver,
  resolveConfinedVaultPath,
  resolveS3Config,
  sanitizeStorageSegment,
  signS3Request,
  validatePdfUpload,
} from './cloudStorage';

test('validatePdfUpload accepts real PDF bytes and rejects spoofed non-PDF files', () => {
  const realPdf = buildSamplePlanPdfBuffer({
    referenceCode: 'GFN-SCH-01',
    title: 'Plan Unifilaire Douala',
    projectName: 'Centrale Solaire Douala',
    categoryLabel: 'PLAN UNIFILAIRE',
    authorName: 'Claire Fotso',
  });
  const ok = validatePdfUpload(realPdf, '../evil/plan unifilaire.pdf', 'application/pdf');
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.safeFileName, 'plan-unifilaire.pdf');
    assert.equal(ok.sha256Hex.length, 64);
  }

  const fakePdf = Buffer.from('<script>alert(1)</script>', 'utf8');
  const bad = validatePdfUpload(fakePdf, 'malware.pdf', 'application/pdf');
  assert.equal(bad.ok, false);
});

test('sanitizeStorageSegment and buildPlanObjectKey neutralize path traversal sequences', () => {
  assert.equal(sanitizeStorageSegment('../../etc/passwd'), 'etc-passwd');
  const key = buildPlanObjectKey({
    projectId: '../proj_douala',
    category: 'multifilaire',
    referenceCode: 'GFN-MUL/01',
    version: 'v2.0',
    uniqueSuffix: 'abcd',
  });
  assert.equal(key, 'plans/proj_douala/multifilaire/GFN-MUL-01_v2.0_abcd.pdf');
  assert.equal(key.includes('..'), false);
});

test('resolveConfinedVaultPath prevents escaping base vault directory', () => {
  const baseDir = '/tmp/gfn-vault-test';
  const resolved = resolveConfinedVaultPath(baseDir, 'plans/proj_douala/unifilaire/test.pdf');
  assert.equal(resolved.startsWith(`${baseDir}/`), true);
});

test('resolveS3Config and signS3Request sign R2/S3/GCS requests with AWS4-HMAC-SHA256', () => {
  const cfg = resolveS3Config({
    S3_ENDPOINT: 'https://account123.r2.cloudflarestorage.com',
    S3_REGION: 'auto',
    S3_BUCKET: 'gfn-plans',
    S3_ACCESS_KEY_ID: 'AKIAEXAMPLE123',
    S3_SECRET_ACCESS_KEY: 'secretExampleKey456',
  });
  assert.ok(cfg);
  const signed = signS3Request({
    method: 'PUT',
    config: cfg!,
    objectKey: 'plans/proj_douala/unifilaire/test.pdf',
    payload: Buffer.from('%PDF-1.4\n', 'ascii'),
    contentType: 'application/pdf',
    now: new Date('2026-11-30T10:00:00Z'),
  });
  assert.equal(
    signed.url,
    'https://account123.r2.cloudflarestorage.com/gfn-plans/plans/proj_douala/unifilaire/test.pdf',
  );
  assert.ok(signed.headers.Authorization.startsWith('AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE123/20261130/auto/s3/aws4_request'));
  assert.equal(signed.headers['x-amz-date'], '20261130T100000Z');
});

test('in-memory CloudStorageDriver writes, reads, and deletes PDFs cleanly', async () => {
  const driver = createCloudStorageDriver({ inMemoryOnly: true, env: {} });
  assert.equal(driver.provider, 'local_vault');
  const sample = buildSamplePlanPdfBuffer({
    referenceCode: 'GFN-IMP-01',
    title: 'Plan Implantation',
    projectName: 'Kribi',
    categoryLabel: 'IMPLANTATION',
    authorName: 'Mireille Biya',
  });
  await driver.putPdf('plans/proj_kribi/implantation/test.pdf', sample);
  const fetched = await driver.getPdf('plans/proj_kribi/implantation/test.pdf');
  assert.ok(fetched);
  assert.equal(fetched!.equals(sample), true);
  await driver.deletePdf('plans/proj_kribi/implantation/test.pdf');
  assert.equal(await driver.getPdf('plans/proj_kribi/implantation/test.pdf'), null);
});
