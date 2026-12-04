import { File, FileText, Folder } from "lucide-react";
import { formatBytes } from "~/lib/format";

type Node = { name: string; size: number; children?: Map<string, Node> };

function build(entries: [string, number][]) {
  const root: Node = { name: "", size: 0, children: new Map() };
  for (const [path, size] of entries) {
    const parts = path.split("/").filter(Boolean);
    let node = root;
    parts.forEach((part, i) => {
      node.size += size;
      const last = i === parts.length - 1;
      let next = node.children!.get(part);
      if (!next) {
        next = { name: part, size: 0, ...(last ? {} : { children: new Map() }) };
        node.children!.set(part, next);
      }
      if (last) next.size = size;
      node = next;
    });
  }
  // A single top-level folder is the skill itself: show its contents.
  if (root.children!.size === 1) {
    const only = [...root.children!.values()][0];
    if (only.children) return only;
  }
  return root;
}

const sorted = (n: Node) =>
  [...(n.children?.values() ?? [])].sort((a, b) =>
    a.name.toLowerCase() === "skill.md" ? -1 : b.name.toLowerCase() === "skill.md" ? 1 : Number(!!b.children) - Number(!!a.children) || a.name.localeCompare(b.name),
  );

/** The real contents of a skill package, as a collapsible directory tree. */
export function FileTree({ entries }: { entries: [string, number][] }) {
  const root = build(entries);
  return (
    <ul className="text-[0.92rem]" role="tree" aria-label="Files in this skill">
      {sorted(root).map((n) => (
        <TreeNode key={n.name} node={n} depth={0} />
      ))}
    </ul>
  );
}

function TreeNode({ node, depth }: { node: Node; depth: number }) {
  const pad = { paddingLeft: `${depth * 1.1 + 0.25}rem` };
  if (!node.children) {
    const isSkill = node.name.toLowerCase() === "skill.md";
    const Icon = /\.(md|txt)$/i.test(node.name) ? FileText : File;
    return (
      <li role="treeitem" className="flex min-h-9 items-center justify-between gap-3 rounded-md pr-1" style={pad}>
        <span className="flex min-w-0 items-center gap-2">
          <Icon className="size-4 shrink-0 text-graphite" aria-hidden="true" />
          <span className={isSkill ? "truncate font-semibold" : "truncate"}>{node.name}</span>
        </span>
        <span className="shrink-0 tabular-nums text-graphite">{formatBytes(node.size)}</span>
      </li>
    );
  }
  const count = countFiles(node);
  return (
    <li role="treeitem" aria-expanded={depth === 0 && count <= 12 ? true : undefined}>
      <details open={depth === 0 && count <= 12} className="group">
        <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-3 rounded-md pr-1 hover:bg-desk [&::-webkit-details-marker]:hidden" style={pad}>
          <span className="flex min-w-0 items-center gap-2">
            <Folder className="size-4 shrink-0 fill-[#e7c97e] text-[#9b7b2c]" aria-hidden="true" />
            <span className="truncate font-medium">{node.name}/</span>
            <span className="shrink-0 text-graphite">{count} {count === 1 ? "file" : "files"}</span>
          </span>
          <span className="shrink-0 tabular-nums text-graphite">{formatBytes(node.size)}</span>
        </summary>
        <ul role="group">
          {sorted(node).map((c) => (
            <TreeNode key={c.name} node={c} depth={depth + 1} />
          ))}
        </ul>
      </details>
    </li>
  );
}

function countFiles(n: Node): number {
  if (!n.children) return 1;
  let t = 0;
  for (const c of n.children.values()) t += countFiles(c);
  return t;
}
