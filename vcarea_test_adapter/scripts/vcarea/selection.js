import { caseIndex } from "@atech/utils/cases.js";

export function planIndex(paths) {
    const index = caseIndex("vcarea-v2");
    for (const path of paths.slice().sort()) {
        const parts = path.split("/");
        const name = parts.pop();
        let parent = index.root;
        for (const directory of parts) {
            parent = index.directory(parent, directory);
        }
        index.leaf(parent, name, { path, name });
    }
    return index;
}
