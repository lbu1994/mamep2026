import Form from "antd/es/form";
import CodeOutlined from "@ant-design/icons/es/icons/CodeOutlined";
import ControlOutlined from "@ant-design/icons/es/icons/ControlOutlined";
import CalculatorOutlined from "@ant-design/icons/es/icons/CalculatorOutlined";
import type { ViewDefinition } from "./model";
import type { Services } from "./services";
import { FormControlView } from "./FormControlView";
import { useCalculator } from "./useCalculator";
import "./plugin-tool.css";

const sectionIcons: Record<string, React.ReactNode> = {
  input: <CodeOutlined aria-hidden />,
  parameters: <ControlOutlined aria-hidden />,
  results: <CalculatorOutlined aria-hidden />,
};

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
    <section
      className="plugin-tool"
      aria-label={label(tool.title)}
      style={
        {
          "--crc-secondary": i18n.theme.colors.textSecondary,
        } as React.CSSProperties
      }
    >
      <div className="plugin-tool__page">
        <Form layout="vertical" size="middle" className="plugin-tool__layout">
          {tool.sections.map((section) => (
            <section
              key={section.id}
              className={`plugin-tool__panel plugin-tool__panel--${section.id}`}
              aria-label={label(section.accessibleTitle ?? section.title)}
            >
              <div className="plugin-tool__section-heading">
                <h2>
                  {sectionIcons[section.id]}
                  {label(section.title)}
                </h2>
                {section.captions?.map((caption, index) =>
                  session.visible(caption.visibleWhen) ? (
                    <span
                      key={index}
                      role={caption.announce ? "status" : undefined}
                      className={
                        caption.announce && session.outputs.hex
                          ? "is-ready"
                          : undefined
                      }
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
