export interface AssetManager {
    init(): Promise<void>;
    /**
     * @param prefix
     * @param n MINIMUM number of items to rename
     */
    listNamesWithPrefix(prefix: string, n: number): Promise<string[]>;
    save(name: string, file: Buffer): Promise<void>;
    /**
     * @param prefix
     * @param n MINIMUM number of items to rename
     */
    deleteMultipleObjects(prefix: string, n: number): Promise<void>;
    /**
     * @param old_prefix
     * @param new_prefix
     * @param n MINIMUM number of items to rename
     */
    renameObjects(
        old_prefix: string,
        new_prefix: string,
        n: number,
    ): Promise<void>;

    getObjects(
        prefix: string,
        n: number,
    ): Promise<
        { id: string; buffer: Buffer }[] | { id: string; url: string }[]
    >;
}
