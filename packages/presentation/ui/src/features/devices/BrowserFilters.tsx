import { Button, Dropdown, Input, Segmented } from "antd";
import { SortAscendingOutlined, SearchOutlined } from "@ant-design/icons";
export function BrowserFilters({
  zh,
  query,
  sort,
  review,
  reset,
  order,
  showChosen,
  search,
  count,
}: {
  zh: boolean;
  query: string;
  sort: string;
  review: boolean;
  count: number;
  reset: () => void;
  order: (value: string) => void;
  showChosen: (value: boolean) => void;
  search: (value: string) => void;
}) {
  const labels = zh
    ? ["默认", "地址 ↑", "地址 ↓", "名称 ↑", "名称 ↓"]
    : ["Default", "Address ↑", "Address ↓", "Name A–Z", "Name Z–A"];
  const keys = ["default", "address", "-address", "name", "-name"];
  return (
    <>
      <Input
        allowClear
        prefix={<SearchOutlined />}
        name="register-search"
        type="search"
        autoComplete="off"
        autoFocus={
          window.matchMedia("(pointer:fine) and (min-width: 760px)").matches
        }
        aria-label={zh ? "搜索寄存器" : "Search"}
        placeholder={
          zh ? "搜索名称、地址、位…" : "Search names, addresses, bits…"
        }
        value={query}
        onChange={(e) => {
          showChosen(false);
          search(e.target.value);
          reset();
        }}
      />
      <div className="device-filters">
        <Segmented
          block
          value={review ? "selected" : "all"}
          options={[
            { value: "all", label: zh ? "全部" : "All" },
            {
              value: "selected",
              label: (zh ? "已选择 " : "Selected ") + count,
            },
          ]}
          onChange={(v) => {
            showChosen(v === "selected");
            reset();
          }}
        />
        <Dropdown
          trigger={["click"]}
          menu={{
            selectable: true,
            selectedKeys: [sort || "default"],
            items: keys.map((key, i) => ({ key, label: labels[i] })),
            onClick: ({ key }) => {
              order(key === "default" ? "" : key);
              reset();
            },
          }}
        >
          <Button
            type="text"
            aria-label={zh ? "排序" : "Sort"}
            icon={<SortAscendingOutlined />}
          />
        </Dropdown>
      </div>
    </>
  );
}
