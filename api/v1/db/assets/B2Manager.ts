import { AssetManager } from "./AssetManager";
import * as b2 from "@backblaze-labs/b2-sdk";

export class B2Manager implements AssetManager {
    b2: b2.B2Client;
    bucket: b2.Bucket | null = null;
    download_url: string;

    constructor() {
        this.b2 = new b2.B2Client({
            applicationKeyId: process.env.BackblazeKeyID!,
            applicationKey: process.env.BackblazeKey!,
        });
        this.download_url = String(process.env.BackblazeDownloadUrl);
    }

    async init(): Promise<void> {
        const res = await this.b2.authorize();
        if (String(process.env.UseCustomBackblazeDownloadUrl) !== "true") {
            this.download_url = res.apiInfo.storageApi.downloadUrl;
        }

        this.bucket = await this.b2.getBucket(process.env.BackblazeBucketName!);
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
        // TODO: figure out file type and tell b2 that
        await this.bucket?.upload({
            fileName: name,
            source: new b2.BufferSource(file),
        });
    }

    async deleteMultipleObjects(prefix: string, n: number): Promise<void> {
        if (!this.bucket) {
            throw new Error("Not initialized!");
        }

        for await (const event of this.bucket.deleteAll({
            prefix,
            pageSize: n,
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
        const old_items = await this.listDataWithPrefix(old_prefix, n);

        await Promise.all(
            old_items.map((item) => {
                const new_name =
                    new_prefix + item.fileName.slice(old_prefix.length);

                return this.bucket
                    ?.copyFile({
                        sourceFileId: item.fileId,
                        fileName: new_name,
                    })
                    .then((_) =>
                        this.bucket?.deleteFileVersion(
                            item.fileName,
                            item.fileId,
                        ),
                    );
            }),
        );
    }

    async listDataWithPrefix(
        prefix: string,
        n: number,
    ): Promise<b2.ListedFileVersion[]> {
        if (!this.bucket) {
            throw new Error("Not initialized!");
        }

        const results = [];
        let startFileName = null;

        while (n > 0) {
            const num = n > 10000 ? 10000 : n;

            const res: b2.ListFileNamesResponse =
                await this.bucket.listFileNames({
                    ...(startFileName ? { startFileName } : {}),
                    pageSize: num,
                    prefix,
                });

            results.push(...res.files);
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
                url: `${this.download_url}/file/${this.bucket?.name}/${id}`,
            };
        });
    }
}
