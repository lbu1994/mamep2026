import Form from "antd/es/form";
import ToolOutlined from "@ant-design/icons/es/icons/ToolOutlined";
import type { ViewDefinition } from "./model";
import type { Services } from "./services";
import { FormControlView } from "./FormControlView";
import { useCalculator } from "./useCalculator";
import "./plugin-tool.css";

export function Calculator({
  services,
  pluginId,
  tool,
}: {
  services: Services;
  pluginId: string;
  tool: Extract<ViewDefinition, { mode: "form" }>;
}): React.ReactNode {
  const i18n = services.context.env;
  const session = useCalculator(services, pluginId, tool);
  const label = (value: ViewDefinition["title"]) =>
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
                <FormControlView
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
