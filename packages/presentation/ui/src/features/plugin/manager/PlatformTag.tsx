import { useTranslation } from "react-i18next";
import Tag from "antd/es/tag";
import Tooltip from "antd/es/tooltip";
import { CheckOutlined, MinusOutlined } from "@ant-design/icons";

export function PlatformTag({ name, supported }: { name: string; supported: boolean }) {
  const { t } = useTranslation();
  const status = t(supported ? "plugins.platformSupported" : "plugins.platformUnavailable");
  return (
    <Tooltip title={status}>
      <Tag icon={supported ? <CheckOutlined aria-hidden /> : <MinusOutlined aria-hidden />}>
        {name}
        <span className="register-table__sr-only"> · {status}</span>
      </Tag>
    </Tooltip>
  );
}
