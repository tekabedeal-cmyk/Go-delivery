import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { ConflictException, Inject, Injectable, OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_DECODED_PIXELS = 40_000_000;
const OBJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

@Injectable()
export class MediaStorageService implements OnModuleInit {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly localMediaDir: string | null;

  constructor(@Inject(ConfigService) config: ConfigService) {
    const endpoint = config.get<string>("S3_ENDPOINT") ?? "http://localhost:9000";
    const accessKeyId = config.get<string>("S3_ACCESS_KEY");
    const secretAccessKey = config.get<string>("S3_SECRET_KEY");
    const localMediaDir = config.get<string>("LOCAL_MEDIA_DIR")?.trim();
    const isProduction = config.get<string>("NODE_ENV") === "production";
    if (isProduction && (!accessKeyId || !secretAccessKey || !config.get<string>("S3_ENDPOINT"))) {
      throw new Error("S3_ENDPOINT, S3_ACCESS_KEY and S3_SECRET_KEY are required in production");
    }
    this.bucket = config.get<string>("S3_BUCKET") ?? "gofoodie";
    this.localMediaDir = localMediaDir ? resolve(localMediaDir) : null;
    this.client = new S3Client({
      region: config.get<string>("S3_REGION") ?? "us-east-1",
      endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: accessKeyId ?? "minioadmin",
        secretAccessKey: secretAccessKey ?? "minioadmin",
      },
    });
  }

  async onModuleInit(): Promise<void> {
    if (this.localMediaDir) {
      await mkdir(this.localMediaDir, { recursive: true });
      return;
    }
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status !== 404 && (error as { name?: string }).name !== "NotFound") {
        throw new ServiceUnavailableException({ code: "MEDIA_STORAGE_UNAVAILABLE", message: "Media storage is unavailable" });
      }
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch (createError) {
        if ((createError as { name?: string }).name !== "BucketAlreadyOwnedByYou") throw createError;
      }
    }
  }

  private async normalizeImage(bytes: Buffer, maxDimension: number, quality: number): Promise<Buffer> {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
      throw new ConflictException({ code: "INVALID_MEDIA", message: "Image must be no larger than 5 MB" });
    }
    try {
      const image = sharp(bytes, { limitInputPixels: MAX_DECODED_PIXELS, failOn: "error" });
      const metadata = await image.metadata();
      if (!metadata.format || !["jpeg", "png", "webp"].includes(metadata.format)) throw new Error("Unsupported format");
      return await image.rotate().resize(maxDimension, maxDimension, { fit: "inside", withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer();
    } catch {
      throw new ConflictException({ code: "INVALID_MEDIA", message: "Upload a valid JPEG, PNG, or WebP image" });
    }
  }

  private async putPrivate(key: string, body: Buffer, contentType: string): Promise<void> {
    if (this.localMediaDir) {
      const target = this.localPath(key);
      await mkdir(resolve(target, ".."), { recursive: true });
      await writeFile(target, body);
      return;
    }
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: "private, max-age=0, no-store",
    }));
  }

  async saveProofPhoto(deliveryId: string, bytes: Buffer): Promise<string> {
    const normalized = await this.normalizeImage(bytes, 1600, 78);
    const objectId = randomUUID();
    await this.putPrivate(`proof/${deliveryId}/${objectId}.jpg`, normalized, "image/jpeg");
    return `/api/v1/media/proof/${encodeURIComponent(deliveryId)}/${objectId}`;
  }

  async savePaymentReceipt(orderId: string, bytes: Buffer): Promise<string> {
    const normalized = await this.normalizeImage(bytes, 1800, 82);
    const objectId = randomUUID();
    await this.putPrivate(`payment-receipts/${orderId}/${objectId}.jpg`, normalized, "image/jpeg");
    return `/api/v1/media/payment-receipts/${encodeURIComponent(orderId)}/${objectId}`;
  }

  async getPaymentReceipt(orderId: string, objectId: string): Promise<Buffer> {
    if (!OBJECT_ID.test(objectId)) throw new ConflictException({ code: "PAYMENT_RECEIPT_NOT_FOUND", message: "Payment receipt not found" });
    const { bytes } = await this.getPrivateObject(`payment-receipts/${orderId}/${objectId}.jpg`);
    return bytes;
  }

  async assertPaymentReceiptExists(orderId: string, reference: string): Promise<void> {
    const prefix = `/api/v1/media/payment-receipts/${encodeURIComponent(orderId)}/`;
    if (!reference.startsWith(prefix)) throw new ConflictException({ code: "INVALID_PAYMENT_RECEIPT", message: "Payment receipt must be uploaded for this order" });
    const objectId = reference.slice(prefix.length);
    if (!OBJECT_ID.test(objectId)) throw new ConflictException({ code: "INVALID_PAYMENT_RECEIPT", message: "Payment receipt reference is invalid" });
    try {
      const key = `payment-receipts/${orderId}/${objectId}.jpg`;
      if (this.localMediaDir) await access(this.localPath(key));
      else await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    }
    catch { throw new ConflictException({ code: "PAYMENT_RECEIPT_NOT_FOUND", message: "Payment receipt upload was not found" }); }
  }

  async saveDriverDocument(userId: string, documentId: string, bytes: Buffer, contentType: string): Promise<string> {
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
      throw new ConflictException({ code: "INVALID_DOCUMENT", message: "Document must be no larger than 5 MB" });
    }
    if (contentType === "application/pdf") {
      if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
        throw new ConflictException({ code: "INVALID_DOCUMENT", message: "Upload a valid PDF document" });
      }
      const key = `documents/${userId}/${documentId}.pdf`;
      await this.putPrivate(key, bytes, "application/pdf");
      return key;
    }
    if (!IMAGE_TYPES.has(contentType)) {
      throw new ConflictException({ code: "INVALID_DOCUMENT", message: "Upload a JPEG, PNG, WebP, or PDF document" });
    }
    const normalized = await this.normalizeImage(bytes, 2400, 85);
    const key = `documents/${userId}/${documentId}.jpg`;
    await this.putPrivate(key, normalized, "image/jpeg");
    return key;
  }

  async deletePrivateObject(key: string): Promise<void> {
    if (this.localMediaDir) {
      try { await unlink(this.localPath(key)); } catch { /* Idempotent local cleanup. */ }
      return;
    }
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async getPrivateObject(key: string): Promise<{ bytes: Buffer; contentType: string }> {
    try {
      if (this.localMediaDir) {
        const bytes = await readFile(this.localPath(key));
        return { bytes, contentType: key.endsWith(".pdf") ? "application/pdf" : "image/jpeg" };
      }
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!result.Body) throw new Error("Object body missing");
      return {
        bytes: Buffer.from(await result.Body.transformToByteArray()),
        contentType: result.ContentType ?? "application/octet-stream",
      };
    } catch {
      throw new ConflictException({ code: "MEDIA_NOT_FOUND", message: "Media object not found" });
    }
  }

  async getProofPhoto(deliveryId: string, objectId: string): Promise<Buffer> {
    if (!OBJECT_ID.test(objectId)) {
      throw new ConflictException({ code: "PROOF_NOT_FOUND", message: "Proof photo not found" });
    }
    const { bytes } = await this.getPrivateObject(`proof/${deliveryId}/${objectId}.jpg`);
    return bytes;
  }

  async assertProofPhotoExists(deliveryId: string, reference: string): Promise<void> {
    const prefix = `/api/v1/media/proof/${encodeURIComponent(deliveryId)}/`;
    if (!reference.startsWith(prefix)) {
      throw new ConflictException({ code: "INVALID_PROOF_PHOTO", message: "Proof photo must be uploaded for this delivery" });
    }
    const objectId = reference.slice(prefix.length);
    if (!OBJECT_ID.test(objectId)) {
      throw new ConflictException({ code: "INVALID_PROOF_PHOTO", message: "Proof photo reference is invalid" });
    }
    try {
      const key = `proof/${deliveryId}/${objectId}.jpg`;
      if (this.localMediaDir) await access(this.localPath(key));
      else await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch {
      throw new ConflictException({ code: "PROOF_NOT_FOUND", message: "Proof photo upload was not found" });
    }
  }

  private localPath(key: string): string {
    if (!this.localMediaDir || key.includes("..") || key.startsWith("/")) throw new Error("Invalid local media path");
    return join(this.localMediaDir, key);
  }
}
