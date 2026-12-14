import { useTranslation } from "react-i18next";
import Form from "antd/es/form";
import ToolOutlined from "@ant-design/icons/es/icons/ToolOutlined";
import type { ToolDefinition } from "@mamep2026/plugin-api/host";
import type { AppHost } from "../host";
import { DevicePluginTool } from "./DevicePluginTool";
import { InteractivePluginTool } from "./InteractivePluginTool";
import { ToolControlView } from "./ToolControlView";
import { useToolSession } from "./useToolSession";
import "./plugin-tool.css";

function DeclaredPluginTool({
  host,
  pluginId,
  tool,
}: {
  host: AppHost;
  pluginId: string;
  tool: Extract<ToolDefinition, { mode: "form" }>;
}): React.ReactNode {
  const { i18n } = useTranslation();
  const session = useToolSession(host, pluginId, tool);
  const label = (value: ToolDefinition["title"]) =>
    i18n.language.startsWith("zh")
      ? (value["zh-CN"] ?? value["en-US"])
      : value["en-US"];
  return (
    <section className="plugin-tool" aria-label={label(tool.title)}>
      <div className="plugin-tool__page">
        <header className="plugin-tool__header">
          <ToolOutlined aria-hidden />
          <h2>{label(tool.title)}</h2>
        </header>
        <Form
          layout="vertical"
          size="middle"
          className={`plugin-tool__layout${tool.sections.some((s) => s.side) ? " plugin-tool__layout--split" : ""}`}
        >
          {tool.sections.map((section) => (
            <section
              key={section.id}
              className={`plugin-tool__panel${section.side ? " plugin-tool__panel--side" : ""}`}
              aria-label={label(section.accessibleTitle ?? section.title)}
            >
              <div className="plugin-tool__section-heading">
                <h3>{label(section.title)}</h3>
                {section.captions?.map((caption, index) =>
                  session.visible(caption.visibleWhen) ? (
                    <span
                      key={index}
                      role={caption.announce ? "status" : undefined}
                    >
                      {label(caption.title)}
                    </span>
                  ) : null,
                )}
              </div>
              {section.controls.map((control, index) => (
                <ToolControlView
                  key={index}
                  control={control}
                  fields={tool.fields}
                  session={session}
                  language={i18n.language}
                  label={label}
                />
              ))}
            </section>
          ))}
        </Form>
      </div>
    </section>
  );
}

/** Dispatch each validated tool declaration to its renderer. */
export function PluginTool(props: {
  host: AppHost;
  pluginId: string;
  tool: ToolDefinition;
  isActive: boolean;
}): React.ReactNode {
  return props.tool.mode === "device" ? (
    <DevicePluginTool {...props} tool={props.tool} />
  ) : props.tool.mode === "interactive" ? (
    <InteractivePluginTool
      {...props}
      tool={props.tool}
      panel={props.tool.panel}
    />
  ) : (
    <DeclaredPluginTool {...props} tool={props.tool} />
  );
}
