import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Menu from "antd/es/menu";
import i18n from "i18next";
import { createRegisterSheet } from "@mamep2026/domain";
import { initI18n } from "../../i18n";
import { buildSheetMenuItems } from "./SheetMenu";

beforeEach(() => initI18n());

it.each([
  [0, 4, false, false],
  [3, 4, false, true],
  [0, 1, true, true],
] as const)(
  "sets close commands for sheet %i of %i and routes each enabled action to its sheet",
  (index, total, othersDisabled, rightDisabled) => {
    const sheet = createRegisterSheet("Target", index);
    const actions = {
      onRename: vi.fn(),
      onDuplicate: vi.fn(),
      onCloseOthers: vi.fn(),
      onCloseToLeft: vi.fn(),
      onCloseToRight: vi.fn(),
      onMoveUp: vi.fn(),
      onMoveDown: vi.fn(),
      onDelete: vi.fn(),
    };
    render(
      <Menu
        items={buildSheetMenuItems(
          i18n.t,
          sheet.sheetId,
          index,
          total,
          actions,
        )}
      />,
    );
    const others = screen.getByRole("menuitem", { name: /Close Others/ });
    const right = screen.getByRole("menuitem", { name: /Close to the Right/ });
    expect(others.getAttribute("aria-disabled") === "true").toBe(
      othersDisabled,
    );
    expect(right.getAttribute("aria-disabled") === "true").toBe(rightDisabled);
    const left = screen.getByRole("menuitem", {name: /Close to the Left/});
    expect(left.getAttribute("aria-disabled") === "true").toBe(index === 0);
    fireEvent.click(left);
    expect(actions.onCloseToLeft.mock.calls).toEqual(index === 0 ? [] : [[sheet.sheetId]]);
    fireEvent.click(others);
    fireEvent.click(right);
    expect(actions.onCloseOthers.mock.calls).toEqual(
      othersDisabled ? [] : [[sheet.sheetId]],
    );
    expect(actions.onCloseToRight.mock.calls).toEqual(
      rightDisabled ? [] : [[sheet.sheetId]],
    );
    for (const [label, callback] of [
      [/Rename/, actions.onRename],
      [/Duplicate/, actions.onDuplicate],
      [/Delete/, actions.onDelete],
    ] as const) {
      fireEvent.click(screen.getByRole("menuitem", { name: label }));
      expect(callback).toHaveBeenCalledExactlyOnceWith(sheet.sheetId);
    }
  },
);
