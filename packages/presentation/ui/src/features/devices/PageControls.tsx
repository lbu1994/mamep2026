import { LeftOutlined, RightOutlined } from "@ant-design/icons";

export const pageSize = 50;

export function PageControls({
  page,
  count,
  set,
  zh,
}: {
  page: number;
  count: number;
  set: (page: number) => void;
  zh: boolean;
}) {
  const pages = Math.ceil(count / pageSize);
  return (
    <span className="device-pages">
      <span role="status">
        {count} {zh ? "项" : "results"}
      </span>
      {pages > 1 && (
        <>
          <button
            className="device-icon"
            aria-label={zh ? "上一页" : "Previous page"}
            disabled={!page}
            onClick={() => set(page - 1)}
          >
            <LeftOutlined aria-hidden />
          </button>
          <span>
            {page + 1} / {pages}
          </span>
          <button
            className="device-icon"
            aria-label={zh ? "下一页" : "Next page"}
            disabled={page + 1 >= pages}
            onClick={() => set(page + 1)}
          >
            <RightOutlined aria-hidden />
          </button>
        </>
      )}
    </span>
  );
}
