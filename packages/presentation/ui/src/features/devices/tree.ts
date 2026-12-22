import { type DeviceCategory } from "@mamep2026/domain";
import {
  local,
  type DeviceItem,
  type DeviceIndex,
} from "@mamep2026/register-table";
export interface Node {
  id: string;
  title: string;
  items: DeviceItem[];
  children: Node[];
}
export function categoryTree(index: DeviceIndex, sort: string) {
  const text = local(index.device, index.language),
    zh = index.language === "zh-CN";
  const buckets = new Map<string, DeviceItem[]>();
  for (const item of index.items) {
    for (const id of item.register.categories?.length
      ? item.register.categories
      : [""]) {
      const items = buckets.get(id) ?? [];
      items.push(item);
      buckets.set(id, items);
    }
  }
  function branch(c: DeviceCategory): Node {
    const items = buckets.get(c.id) ?? [];
    if (sort)
      items.sort(
        (a, b) =>
          (sort.includes("name")
            ? a.name.localeCompare(b.name, index.language)
            : a.address - b.address) * (sort.startsWith("-") ? -1 : 1),
      );
    const children = (c.children ?? [])
      .map(branch)
      .filter((n) => n.items.length || n.children.length);
    return { id: c.id, title: text(c.name), items, children };
  }
  const root = branch({
    id: "*",
    name: zh ? "全选" : "Select all",
    children: [
      ...(index.device.categories ?? []),
      { id: "", name: zh ? "未分类" : "Uncategorized" },
    ],
  });
  const all = new Set<DeviceItem>();
  function visit(node: Node) {
    for (const item of node.items) all.add(item);
    node.children.forEach(visit);
  }
  visit(root);
  return { root, all: [...all] };
}
export function visibleTree(
  root: Node,
  filter: Set<DeviceItem> | null,
  collapsed: Set<string>,
) {
  interface Line {
    depth: number;
    node: Node;
    items: DeviceItem[];
    item?: DeviceItem;
  }
  function walk(
    node: Node,
    depth: number,
  ): { lines: Line[]; items: DeviceItem[] } {
    const children = node.children.map((child) => walk(child, depth + 1));
    const items = node.items.filter((i) => !filter || filter.has(i));
    const subtree = [
      ...new Set([...items, ...children.flatMap((c) => c.items)]),
    ];
    const lines: Line[] = subtree.length
      ? [{ node, depth, items: subtree }]
      : [];
    if (filter || !collapsed.has(node.id)) {
      for (const item of items)
        lines.push({ node, depth: depth + 1, item, items: [item] });
      for (const child of children)
        for (const line of child.lines) lines.push(line);
    }
    return { items: subtree, lines };
  }
  return walk(root, 0);
}
