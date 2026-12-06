import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

export async function openRegisterType(cell: HTMLElement) {
  const control = await within(cell).findByRole("combobox");
  await userEvent.click(control);
  return waitFor(() => {
    const popup = document.querySelector<HTMLElement>(
      ".register-type-menu:not(.ant-select-dropdown-hidden):not([class*=leave])",
    );
    if (!popup || !popup.querySelector("[role=menuitemcheckbox]"))
      throw new Error("Missing open Type menu");
    return within(popup);
  });
}

export async function chooseRegisterType(
  cell: HTMLElement,
  label: string,
  scale?: string,
) {
  const menu = await openRegisterType(cell);
  fireEvent.click(menu.getByRole("menuitemcheckbox", { name: label }));
  if (scale !== undefined)
    fireEvent.click(
      await menu.findByRole("menuitemcheckbox", { name: `Scale ×${scale}` }),
    );
}
