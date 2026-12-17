import { DBController } from "../DBController";
import { AssetManager } from "./AssetManager";

export class MinioManager implements AssetManager {
    db: DBController;
    bucket_name: string = "project-assets";

    constructor(db: DBController) {
        this.db = db;
    }

    async init(): Promise<void> {}

    listNamesWithPrefix(prefix: string, _: number): Promise<string[]> {
        return this.db.listWithPrefix(this.bucket_name, prefix);
    }

    async save(name: string, file: Buffer): Promise<void> {
        await this.db.minioClient.putObject(this.bucket_name, name, file);
    }

    async renameObjects(
        old_prefix: string,
        new_prefix: string,
        _: number,
    ): Promise<void> {
        const files = await this.listNamesWithPrefix(old_prefix, _);

        await Promise.all(
            files.map((file_name) => {
                const new_name =
                    new_prefix + file_name.slice(old_prefix.length);
                return this.db.minioClient.copyObject(
                    this.bucket_name,
                    new_name,
                    `/${this.bucket_name}/${file_name}`,
                );
            }),
        ).then((_) =>
            this.db.minioClient.removeObjects(this.bucket_name, files),
        );
    }

    async deleteMultipleObjects(prefix: string, _: number): Promise<void> {
        const objects_list = await this.listNamesWithPrefix(prefix, _);
        await this.db.minioClient.removeObjects(this.bucket_name, objects_list);
    }

    async getObjects(
        prefix: string,
        n: number,
    ): Promise<{ id: string; buffer: Buffer }[]> {
        const files = await this.listNamesWithPrefix(prefix, n);

        return Promise.all(
            files.map(async (file_name) => {
                const id = file_name.slice(prefix.length);
                const buffer = await this.db.readObjectFromBucket(
                    this.bucket_name,
                    file_name,
                );
                return {
                    id,
                    buffer,
                };
            }),
        );
    }
}
