import type { Mount } from "@mamep2026/plugin-sdk";
import { createController, renderPage } from "@mamep2026/plugin-ui";
import { Calculator } from "./Calculator";
import { calculator, manifest } from "./plugin";
import { updateSchema, type Action, type ViewUpdate } from "./model";
export const mount: Mount = async (root, context) => {
  const services = await createController<Action, ViewUpdate>(
    context,
    (value) => updateSchema.parse(value),
  );

  return renderPage(root, context, () => (
    <Calculator services={services} pluginId={manifest.id} tool={calculator} />
  ));
};
