import "dotenv/config";
import { MongoClient } from "mongodb";
import * as mongodb from "mongodb";
import * as Minio from "minio";
import { ulid } from "ulid";
import { createHash } from "node:crypto";
import { retryIfFailure } from "@/utils/misc";
import {
    BBListFileNames,
    BBUploadURL,
    FeedItem,
    FollowingData,
    IllegalListEntry,
    LoggedIP,
    MessageBase,
    OAuthID,
    OAuthState,
    OTTCode,
    PasswordResetState,
    PolicyUpdateInfo,
    ProjectData,
    ProjectStatItem,
    Report,
    RuntimeConfigItem,
    SentEmail,
    TagWeight,
    UserBlock,
    UserData,
} from "./types";
import Mailjet from "node-mailjet";
import B2 from "backblaze-b2";

export class DBController {
    client: MongoClient;
    db: mongodb.Db;
    users: mongodb.Collection<UserData>;
    accountCustomization: mongodb.Collection;
    loggedIPs: mongodb.Collection<LoggedIP>;
    passwordResetStates: mongodb.Collection<PasswordResetState>;
    sentEmails: mongodb.Collection<SentEmail>;
    followers: mongodb.Collection<FollowingData>;
    oauthIDs: mongodb.Collection<OAuthID>;
    reports: mongodb.Collection<Report>;
    runtimeConfig: mongodb.Collection<RuntimeConfigItem>;
    projects: mongodb.Collection<ProjectData>;
    projectStats: mongodb.Collection<ProjectStatItem>;
    messages: mongodb.Collection<MessageBase>;
    oauthStates: mongodb.Collection<OAuthState>;
    oneTimeTkCodes: mongodb.Collection<OTTCode>;
    userFeed: mongodb.Collection<FeedItem>;
    illegalList: mongodb.Collection<IllegalListEntry>;
    lastPolicyUpdates: mongodb.Collection<PolicyUpdateInfo>;
    blocking: mongodb.Collection<UserBlock>;
    tagWeights: mongodb.Collection<TagWeight>;
    performance_logging: mongodb.Collection;

    minioClient: Minio.Client;

    b2_client: B2 | undefined = undefined;
    b2_auth_promise: Promise<B2> | null = null;
    b2_expires_at: number = 0;

    using_backblaze = String(process.env.UseBackblaze) === "true";

    mailjet: Mailjet;

    constructor() {
        // TODO: add more indexes

        this.client = new MongoClient(
            process.env.MongoUri || "mongodb://localhost:27017",
        );

        this.db = this.client.db("pm_apidata");
        this.users = this.db.collection("users");

        this.accountCustomization = this.db.collection("accountCustomization");
        this.loggedIPs = this.db.collection("loggedIPs");

        this.passwordResetStates = this.db.collection("passwordResetStates");

        this.sentEmails = this.db.collection("sentEmails");

        this.followers = this.db.collection("followers");
        this.oauthIDs = this.db.collection("oauthIDs");
        this.reports = this.db.collection("reports");
        this.runtimeConfig = this.db.collection("runtimeConfig");

        this.projects = this.db.collection("projects");

        this.projectStats = this.db.collection("projectStats");

        this.messages = this.db.collection("messages");

        this.oauthStates = this.db.collection("oauthStates");

        this.oneTimeTkCodes = this.db.collection("ottCodes");

        this.userFeed = this.db.collection("userFeed");

        this.illegalList = this.db.collection("illegalList");
        this.lastPolicyUpdates = this.db.collection("lastPolicyUpdates");

        this.blocking = this.db.collection("blocking");

        this.tagWeights = this.db.collection("tagWeights");
        this.performance_logging = this.db.collection("system.profile");

        // Setup minio

        this.minioClient = new Minio.Client({
            endPoint: String(process.env.MinioEndPoint),
            port: Number(process.env.MinioPort),
            useSSL: false,
            accessKey: process.env.MinioClientID,
            secretKey: process.env.MinioClientSecret,
            retryOptions: {
                maximumRetryCount: 0,
            },
        });

        this.mailjet = new Mailjet({
            apiKey: process.env.MJApiKeyPublic,
            apiSecret: process.env.MJApiKeyPrivate,
        });
    }

    async init(): Promise<void> {
        await this.client.connect();
        await this.users.createIndex({ username: 1 }, { unique: true });
        await this.users.createIndex({ id: 1 }, { unique: true });
        await this.users.createIndex({ token: 1 }, { unique: true });
        await this.users.createIndex({ email: 1 });
        await this.users.createIndex({ unbanTime: 1 });
        await this.users.createIndex({ firstLogin: 1 });
        await this.loggedIPs.createIndex({ id: 1 });
        await this.loggedIPs.createIndex({ ip: 1 });
        await this.passwordResetStates.createIndex(
            { createdAt: 1 },
            { expireAfterSeconds: Number(process.env.LinkExpire) * 60 },
        );
        await this.passwordResetStates.createIndex({ state: 1, email: 1 });
        await this.passwordResetStates.createIndex({ email: 1 });
        await this.sentEmails.dropIndexes();
        await this.sentEmails.createIndex(
            { sentAt: 1 },
            { expireAfterSeconds: Number(process.env.LinkExpire) * 60 },
        );
        await this.sentEmails.createIndex({ userid: 1, sentAt: -1 });
        await this.sentEmails.createIndex({ userip: 1, sentAt: -1 });
        if (!(await this.runtimeConfig.findOne({ id: "viewingEnabled" }))) {
            this.runtimeConfig.insertOne({
                id: "viewingEnabled",
                value: String(process.env.ViewingEnabled) === "true",
            });
        }
        if (!(await this.runtimeConfig.findOne({ id: "uploadingEnabled" }))) {
            this.runtimeConfig.insertOne({
                id: "uploadingEnabled",
                value: String(process.env.UploadingEnabled) === "true",
            });
        }
        if (
            !(await this.runtimeConfig.findOne({
                id: "accountCreationEnabled",
            }))
        ) {
            this.runtimeConfig.insertOne({
                id: "accountCreationEnabled",
                value: String(process.env.AccountCreationEnabled) === "true",
            });
        }
        await this.projects.createIndex({
            title: "text",
            instructions: "text",
            notes: "text",
        });
        await this.projects.createIndex({ id: 1 }, { unique: true });
        await this.projects.createIndex({
            lastUpdate: -1,
            views: -1,
            date: -1,
        });
        await this.projectStats.createIndex({ projectId: -1, type: -1 });
        await this.messages.createIndex({ receiver: -1, id: -1 });
        await this.messages.createIndex({ "message.previous": 1 });
        await this.oauthStates.createIndex(
            { createdAt: 1 },
            { expireAfterSeconds: 60 * 5 },
        ); // give 5 minutes
        await this.oneTimeTkCodes.createIndex(
            { expiresAt: 1 },
            { expireAfterSeconds: 0 },
        );

        await this.followers.createIndex({ active: 1 });
        await this.followers.createIndex({ target: 1, active: 1 });
        await this.followers.createIndex({ target: 1, follower: 1 });
        await this.followers.createIndex({ follower: 1, target: 1, active: 1 });

        await this.oauthIDs.createIndex({ id: 1 });
        await this.oauthIDs.createIndex({ id: 1, method: 1 });
        await this.oauthIDs.createIndex({ method: 1, code: 1 });

        await this.oauthStates.createIndex({ state: 1 });

        await this.userFeed.createIndex({ userID: 1, date: -1 });
        await this.userFeed.createIndex({ data: 1 });

        await this.reports.createIndex({ resolved: 1, date: -1 });
        await this.reports.createIndex({ type: 1, resolved: 1, date: -1 });
        await this.reports.createIndex({ reportee: 1, resolved: 1, date: -1 });
        await this.reports.createIndex({ reporter: 1, resolved: 1, date: -1 });
        await this.reports.createIndex({ reporter: 1, reportee: 1 });

        await this.projectStats.createIndex({
            projectId: 1,
            userId: 1,
            type: 1,
        });
        await this.projectStats.createIndex({ projectId: 1 });

        await this.messages.createIndex({ id: 1 });
        await this.messages.createIndex({ receiver: 1, date: -1 });

        await this.blocking.createIndex({ blocker: 1, target: 1, active: 1 });
        await this.blocking.createIndex({ target: 1, active: 1 });
        await this.blocking.createIndex({ target: 1 });

        if (!(await this.lastPolicyUpdates.findOne({ id: "privacyPolicy" }))) {
            this.lastPolicyUpdates.insertOne({
                id: "privacyPolicy",
                lastUpdate: Date.now(),
            });
            this.lastPolicyUpdates.insertOne({
                id: "TOS",
                lastUpdate: Date.now(),
            });
            this.lastPolicyUpdates.insertOne({
                id: "guidelines",
                lastUpdate: Date.now(),
            });
        }

        {
            if (
                !(await this.illegalList.countDocuments({ id: "illegalWords" }))
            ) {
                this.illegalList.insertOne({ id: "illegalWords", items: [] });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "illegalWebsites",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "illegalWebsites",
                    items: [],
                });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "spacedOutWordsOnly",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "spacedOutWordsOnly",
                    items: [],
                });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "potentiallyUnsafeWords",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "potentiallyUnsafeWords",
                    items: [],
                });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "potentiallyUnsafeWordsSpacedOut",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "potentiallyUnsafeWordsSpacedOut",
                    items: [],
                });
            }

            if (
                !(await this.illegalList.countDocuments({
                    id: "legalExtensions",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "legalExtensions",
                    items: [],
                });
            }

            if (
                !(await this.illegalList.countDocuments({
                    id: "unsafeUsernames",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "unsafeUsernames",
                    items: [],
                });
            }
            if (
                !(await this.illegalList.countDocuments({
                    id: "potentiallyUnsafeUsernames",
                }))
            ) {
                this.illegalList.insertOne({
                    id: "potentiallyUnsafeUsernames",
                    items: [],
                });
            }
        }

        // project bucket
        await this.makeBucket("projects");
        // project thumbnail bucket
        await this.makeBucket("project-thumbnails");
        // project asset bucket
        await this.makeBucket("project-assets");
        // pfp bucket
        await this.makeBucket("profile-pictures");

        if (this.using_backblaze) {
            this.b2_client = new B2({
                applicationKeyId: String(process.env.BackblazeKeyID),
                applicationKey: String(process.env.BackblazeKey),
            });
            await this.b2_client.authorize();
        }
    }

    async generateBBAuthToken(): Promise<void> {
        const key_id = process.env.BackblazeKeyID;
        const key = process.env.BackblazeKey;

        const auth_header =
            "Basic" + Buffer.from(key_id + ":" + key).toString("base64");

        const headers = new Headers();
        headers.set("Authorization", auth_header);

        const results = await fetch(
            "https://api.backblazeb2.com/b2api/v4/b2_authorize_account",
            {
                headers,
            },
        ).then((res) => res.json());

        this.bb_auth_token = results.authorizationToken;

        const hour = 1000 * 60 * 60;
        const day = hour * 24;
        this.need_new_bb_auth_token = Date.now() + day - hour;

        const sa = results.apiInfo.storageApi;
        this.bb_api_url = sa.apiUrl;
        this.bb_download_url =
            String(process.env.UseCustomBackblazeDownloadUrl) === "true"
                ? process.env.BackblazeDownloadUrl
                : sa.downloadUrl;

        this.bb_upload_urls = {};
        await this.generateBBUploadURL();
    }

    async generateBBUploadURL(): Promise<BBUploadURL | null> {
        const headers = new Headers();
        headers.set("Authorization", await this.getBBAuthToken());

        const hour = 1000 * 60 * 60;
        const day = hour * 24;
        const need_new = Date.now() + day - hour;

        try {
            const results = await fetch(
                `${this.bb_api_url}/b2api/v4/b2_get_upload_url?bucketId=${process.env.BackblazeBucketID}`,
                {
                    headers,
                },
            ).then((res) => res.json());

            const index = ulid();

            this.bb_upload_urls[index] = {
                url: results.uploadUrl,
                token: results.authorizationToken,
                expires: need_new,
                in_use: false,
                index,
            };

            return this.bb_upload_urls[index];
        } catch (e) {
            console.error(`failed to get BB upload url: ${e}`);
            return null;
        }
    }

    async getBBAuthToken(): Promise<string> {
        if (this.need_new_bb_auth_token <= Date.now()) {
            await this.generateBBAuthToken();
        }

        return this.bb_auth_token;
    }

    async getBBUploadUrl(): Promise<BBUploadURL | null> {
        for (const key in this.bb_upload_urls) {
            const url_data = this.bb_upload_urls[key];
            if (Date.now() > url_data.expires) {
                this.removeBBUrl(url_data);
                continue;
            }

            if (!url_data.in_use) {
                // i dont trust JS object shenanigans... its probably a reference,
                // but better safe than sorry
                this.bb_upload_urls[key].in_use = true;
                return url_data;
            }
        }

        const data = await this.generateBBUploadURL();

        if (!data) {
            return null;
        }

        this.bb_upload_urls[data.index].in_use = true;
        return data;
    }

    async doneWithBBUpload(url_data: BBUploadURL): Promise<void> {
        this.bb_upload_urls[url_data.index].in_use = false;
    }

    async removeBBUrl(url_data: BBUploadURL): Promise<void> {
        delete this.bb_upload_urls[url_data.index];
    }

    async listDataWithPrefixBackblaze(
        prefix: string,
        n: number = 1000,
    ): Promise<BBListFileNames> {
        // n is default 1k because max per class c is 1k, so we don't wanna go above that.
        // if we do, it charges us for 2 instead of 1.
        // we shouldn't have that many assets anyways.

        const headers = new Headers();
        headers.set("Authorization", await this.getBBAuthToken());

        const bucketID = process.env.BackblazeBucketID;

        const results = [];
        let startFileName = "";

        while (n !== 0) {
            const num = n > 10000 ? 10000 : n;

            let url =
                this.bb_api_url +
                `/b2api/v4/b2_list_file_names?bucketId=${bucketID}&maxFileCount=${num}&prefix=${encodeURIComponent(prefix)}`;

            if (startFileName) {
                url += `&startFileName=${encodeURIComponent(startFileName)}`;
            }

            const res = (await retryIfFailure(
                () =>
                    fetch(url, {
                        headers,
                    }).then((res) => res.json()),
                3,
                300,
            )) as BBListFileNames;

            results.push(...res.files);

            n -= num;

            startFileName = res.nextFileName;
        }

        return {
            files: results,
            nextFileName: startFileName,
        };
    }

    async listNamesWithPrefixBackblaze(
        prefix: string,
        n: number = 1000,
    ): Promise<string[]> {
        return (await this.listDataWithPrefixBackblaze(prefix, n)).files.map(
            (file) => file.fileName,
        );
    }

    async saveToBackblaze(name: string, file: Buffer): Promise<boolean> {
        const upload = async (): Promise<boolean> => {
            const url_data = await this.getBBUploadUrl();

            if (!url_data) {
                throw new Error("can't find bb upload url");
            }

            const upload_url = url_data.url;
            const auth_token = url_data.token;

            const headers = new Headers();
            headers.set("Authorization", auth_token);
            headers.set("X-Bz-File-Name", encodeURIComponent(name));
            headers.set("Content-Type", "b2/x-auto");
            headers.set("Content-Length", String(file.length));

            const hash = createHash("sha1");
            hash.update(file);
            headers.set("X-Bz-Content-Sha1", hash.digest("hex"));

            try {
                const result = await fetch(upload_url, {
                    method: "POST",
                    headers,
                    body: new Uint8Array(file),
                });

                if (!result.ok) {
                    this.removeBBUrl(url_data);
                    throw new Error("Backblaze upload failed");
                }

                this.doneWithBBUpload(url_data);
                return true;
            } catch (e) {
                this.removeBBUrl(url_data);
                throw e;
            }
        };

        try {
            return await retryIfFailure(upload, 2, 200, (e) =>
                console.warn(`Backblaze upload failed, retrying: ${e}`),
            );
        } catch (e) {
            // TODO: log to webhook and ping either Ian or devs
            console.error("Backblaze IS NOT SAVING!!!!!", e);
            return false;
        }
    }

    getBackblazeDownloadUrl(name: string): string {
        return `${this.bb_download_url}/file/${process.env.BackblazeBucketName}/${name}`;
    }

    async renameObjectBackblaze(
        old_name: string,
        new_name: string,
    ): Promise<void> {
        const id = await this.getBBFileID(old_name);

        await this.copyObjectBackblazeID(id, new_name);
        await this.deleteFileBackblazeID(old_name, id);
    }

    async copyObjectBackblazeID(
        file_id: string,
        new_name: string,
    ): Promise<void> {
        const auth_token = await this.getBBAuthToken();
        const api_url = this.bb_api_url;

        const headers = new Headers();
        headers.set("Authorization", auth_token);

        const body = JSON.stringify({
            sourceFileId: file_id,
            destinationBucketId: process.env.BackblazeBucketID,
            fileName: new_name,
            metadataDirective: "COPY",
        });

        const url = api_url + "/b2api/v4/b2_copy_file";

        const result = await fetch(url, {
            method: "POST",
            headers,
            body,
        });

        if (!result.ok) {
            console.error(
                `FAILED TO COPY!!!! VERY BAD!!! ${JSON.stringify(await result.json())}`,
            );
        }
    }

    async deleteFileBackblazeID(
        fileName: string,
        fileId: string,
    ): Promise<void> {
        const auth_token = await this.getBBAuthToken();
        const api_url = this.bb_api_url;

        const headers = new Headers();
        headers.set("Authorization", auth_token);

        const body = JSON.stringify({
            fileName,
            fileId,
            bypassGovernance: false,
        });

        const url = api_url + "/b2api/v4/b2_delete_file_version";

        const result = await fetch(url, {
            method: "POST",
            headers,
            body,
        });

        if (!result.ok) {
            const data = await result.json();
            if (data.code !== "file_not_present") {
                console.warn(`Failed to delete file ${JSON.stringify(data)}`);
            }
        }
    }

    async getBBFileID(name: string): Promise<string> {
        // boy do i hate backblaze
        return (await this.listNamesWithPrefixBackblaze(name, 1))[0];
    }

    async deleteMultipleObjectsBackblaze(
        prefix: string,
        n = 1000,
    ): Promise<void> {
        const objects = await this.listDataWithPrefixBackblaze(prefix, n);

        for (const obj of objects.files) {
            await this.deleteFileBackblazeID(obj.fileName, obj.fileId);
        }
    }

    async makeBucket(bucketName: string): Promise<void> {
        if (!(await this.minioClient.bucketExists(bucketName))) {
            await this.minioClient.makeBucket(bucketName);
        }
    }

    async readObjectFromBucket(
        bucketName: string,
        objectName: string,
    ): Promise<Buffer> {
        const stream = await this.minioClient.getObject(bucketName, objectName);

        const chunks: Buffer[] = [];

        return new Promise((resolve, reject) => {
            stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
            stream.on("end", () => resolve(Buffer.concat(chunks)));
            stream.on("error", (err) => {
                console.error(`Error reading from bucket: ${err}`);
                reject(err);
            });
        });
    }

    async deleteMultipleObjects(
        bucketName: string,
        prefix: string,
    ): Promise<void> {
        // TODO: this still errors because currently the minio sdk
        // has an "outdated" version of fast-xml-parser
        // basically its paging has the wrong limit
        // so its like "no this is too long"
        // and then it doesnt page because the JS ecosystem sucks
        const stream = this.minioClient.listObjectsV2(bucketName, prefix, true);

        const chunks: string[] = [];

        return new Promise((resolve, reject) => {
            stream.on("data", (chunk) => {
                if (chunk.name) {
                    chunks.push(chunk.name);
                }
            });
            stream.on("error", (err) =>
                console.error(`Error listing objects: ${err}`),
            );
            stream.on("end", () => {
                const names = chunks.map((chunk) => {
                    return chunk.split("_")[1];
                });
                this.minioClient
                    .removeObjects(bucketName, names)
                    .then(() => resolve());
            });
        });
    }

    async renameObjectMinio(
        bucket: string,
        old_key: string,
        new_key: string,
    ): Promise<void> {
        try {
            await this.minioClient.copyObject(
                bucket,
                new_key,
                `/${bucket}/${old_key}`,
            );
            await this.minioClient.removeObject(bucket, old_key);
        } catch (err) {
            console.error(`Error renaming object: ${err}`);
        }
    }

    listWithPrefix(bucket: string, prefix: string): Promise<string[]> {
        return new Promise((resolve, reject) => {
            const objectNames: string[] = [];

            const stream = this.minioClient.listObjects(bucket, prefix, true);

            stream.on("data", (obj) => {
                if (obj.name) {
                    objectNames.push(obj.name);
                }
            });

            stream.on("error", (err) => {
                reject(err);
            });

            stream.on("end", () => {
                resolve(objectNames);
            });
        });
    }
}
