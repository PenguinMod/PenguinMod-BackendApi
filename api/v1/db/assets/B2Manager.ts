import { AssetManager } from "./AssetManager";
import * as b2 from "@backblaze-labs/b2-sdk";

export class B2Manager implements AssetManager {
    b2: b2.B2Client;
    bucket: b2.Bucket | null = null;
    download_url: string;

    constructor() {
        if (!process.env.BackblazeKeyID || !process.env.BackblazeKey) {
            throw new Error("Missing Backblaze key!");
        }

        this.b2 = new b2.B2Client({
            applicationKeyId: process.env.BackblazeKeyID,
            applicationKey: process.env.BackblazeKey,
        });
        this.download_url = process.env.BackblazeDownloadUrl || "";
    }

    async init(): Promise<void> {
        const res = await this.b2.authorize();
        if (String(process.env.UseCustomBackblazeDownloadUrl) !== "true") {
            this.download_url = res.apiInfo.storageApi.downloadUrl;
        } else if (!process.env.BackblazeDownloadUrl) {
            throw new Error("Missing backblaze download url!");
        }

        if (!process.env.BackblazeBucketName) {
            throw new Error("Missing Backblaze bucket name!");
        }
        this.bucket = await this.b2.getBucket(process.env.BackblazeBucketName);
    }

    async listNamesWithPrefix(prefix: string, n: number): Promise<string[]> {
        return (await this.listDataWithPrefix(prefix, n)).map(
            (file) => file.fileName,
        );
    }

    // TODO: when uploading a project, the assets are already in the fs.
    // this sdk allows us to stream from the fs. we should do that instead
    // of reading into mem, then writing back to b2.
    async save(name: string, file: Buffer): Promise<void> {
        if (!this.bucket) {
            throw new Error("Not initialized!");
        }

        // TODO: figure out file type and tell b2 that
        await this.bucket.upload({
            fileName: name,
            source: new b2.BufferSource(file),
        });
    }

    async deleteMultipleObjects(prefix: string): Promise<void> {
        if (!this.bucket) {
            throw new Error("Not initialized!");
        }

        for await (const event of this.bucket.deleteAll({
            prefix,
        })) {
            if (event.type === "error") {
                console.warn(
                    `BB delete file failed: ${event.fileName}. message: ${event.message}`,
                );
            }
        }
    }

    async renameObjects(
        old_prefix: string,
        new_prefix: string,
        n: number,
    ): Promise<void> {
        async function mapPool<T>(
            items: T[],
            size: number,
            fn: (item: T) => Promise<void>,
        ): Promise<{ item: T; error: unknown }[]> {
            const failures: { item: T; error: unknown }[] = [];
            let i = 0;

            const workers = Array.from(
                { length: Math.min(size, items.length) },
                async () => {
                    while (i < items.length) {
                        const item = items[i++];
                        try {
                            await fn(item);
                        } catch (error) {
                            failures.push({ item, error });
                        }
                    }
                },
            );

            await Promise.all(workers);
            return failures;
        }

        if (!this.bucket) {
            throw new Error("Not initialized!");
        }
        const bucket = this.bucket;

        const old_items = await this.listDataWithPrefix(old_prefix, n);

        const failures = await mapPool(old_items, 16, async (item) => {
            const new_name =
                new_prefix + item.fileName.slice(old_prefix.length);
            await bucket.copyFile({
                sourceFileId: item.fileId,
                fileName: new_name,
            });
            await bucket.deleteFileVersion(item.fileName, item.fileId);
        });

        if (failures.length > 0) {
            for (const f of failures) {
                console.warn(`rename failed: ${f.item.fileName}`, f.error);
            }
            throw new Error(
                `${failures.length}/${old_items.length} renames failed`,
            );
        }
    }

    async listDataWithPrefix(
        prefix: string,
        n: number,
    ): Promise<b2.ListedFileVersion[]> {
        if (!this.bucket) {
            throw new Error("Not initialized!");
        }

        const results: b2.ListedFileVersion[] = [];
        let startFileName: string | null = null;

        while (n > 0) {
            const res: b2.ListFileNamesResponse =
                await this.bucket.listFileNames({
                    ...(startFileName ? { startFileName } : {}),
                    pageSize: Math.min(n, 10000),
                    prefix,
                });

            results.push(...res.files);
            n -= res.files.length;

            if (!res.nextFileName) {
                break;
            }
            startFileName = res.nextFileName;
        }

        return results;
    }

    async getObjects(
        prefix: string,
        n: number,
    ): Promise<{ id: string; url: string }[]> {
        const files = await this.listNamesWithPrefix(prefix, n);

        return files.map((file_name) => {
            const id = file_name.slice(prefix.length);
            return {
                id,
                url: `${this.download_url}/file/${this.bucket?.name}/${file_name}`,
            };
        });
    }
}
