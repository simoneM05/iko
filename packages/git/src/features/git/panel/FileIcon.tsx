import { getFileTreeIconSvg } from "@thock/files/features/files/fileIcons";

export const FileIcon = ({ path }: { path: string }) => <span aria-hidden className="size-4 shrink-0 [&>svg]:size-4" dangerouslySetInnerHTML={{ __html: getFileTreeIconSvg(path.slice(path.lastIndexOf("/") + 1), false, false) }} />;
