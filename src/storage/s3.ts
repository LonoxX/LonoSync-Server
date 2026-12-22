import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { env } from '../env';

const s3 = new S3Client({
  endpoint: env.S3.endpoint,
  region: env.S3.region,
  credentials: { accessKeyId: env.S3.accessKey, secretAccessKey: env.S3.secretKey },
  forcePathStyle: env.S3.forcePathStyle,
});

const BUCKET = env.S3.bucket;

export const keyOf = (userId: string, chunkId: string) => `chunks/${userId}/${chunkId}`;

function isNotFound(e: unknown): boolean {
  const err = e as { $metadata?: { httpStatusCode?: number }; name?: string };
  return err?.$metadata?.httpStatusCode === 404 || err?.name === 'NotFound' || err?.name === 'NoSuchKey';
}

export async function ensureBucket(): Promise<void> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: BUCKET }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
  }
}

export async function chunkExists(userId: string, chunkId: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: keyOf(userId, chunkId) }));
    return true;
  } catch (e) {
    if (isNotFound(e)) return false;
    throw e;
  }
}

export async function putChunk(userId: string, chunkId: string, body: Buffer): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: keyOf(userId, chunkId),
      Body: body,
      ContentType: 'application/octet-stream',
    }),
  );
}

export async function getChunk(userId: string, chunkId: string): Promise<Buffer | null> {
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: keyOf(userId, chunkId) }));
    const bytes = await r.Body!.transformToByteArray();
    return Buffer.from(bytes);
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

// Keep share media outside chunks/ so chunk GC cannot delete it.
export const mediaKeyOf = (token: string, mediaId: string) => `share-media/${token}/${mediaId}`;

export async function putShareMedia(token: string, mediaId: string, body: Buffer): Promise<void> {
  await s3.send(
    new PutObjectCommand({
      Bucket: BUCKET,
      Key: mediaKeyOf(token, mediaId),
      Body: body,
      ContentType: 'application/octet-stream',
    }),
  );
}

export async function getShareMedia(token: string, mediaId: string): Promise<Buffer | null> {
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: mediaKeyOf(token, mediaId) }));
    const bytes = await r.Body!.transformToByteArray();
    return Buffer.from(bytes);
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export async function deleteObjects(keys: string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const result = await s3.send(new DeleteObjectsCommand({
    Bucket: BUCKET, Delete: { Objects: keys.map(Key => ({ Key })) },
  }));
  const errors = result.Errors ?? [];
  if (errors.some(error => !error.Key)) return new Set(keys);
  return new Set(errors.map(error => error.Key!));
}
