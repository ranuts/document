/**
 * 19. STDEVA must skip empty referenced cells before numeric coercion.
 * The SDK turns cEmpty into zero, which changes the sample size for
 * individual references and ranges with stored blanks (e.g. merged cells).
 */
interface Operand {
  type: number;
  getValue(): unknown;
}

interface Formula {
  Calculate(args: Operand[], ...rest: unknown[]): unknown;
}

interface SpreadsheetSdk {
  cFormulaFunction?: { STDEVA?: { prototype: Formula } };
  cElementType: {
    empty: number;
    cell: number;
    cell3D: number;
    cellsRange: number;
    cellsRange3D: number;
    array: number;
  };
  cError: new (code: number) => unknown;
  cErrorType: { division_by_zero: number };
}

export function installStdevaGuard(win: Window): boolean {
  const frame = win as Window & { AscCommonExcel?: SpreadsheetSdk; __ooStdevaGuarded?: boolean };
  if (frame.__ooStdevaGuarded) return true;
  const sdk = frame.AscCommonExcel;
  const formula = sdk?.cFormulaFunction?.STDEVA?.prototype;
  if (!sdk?.cElementType || !sdk.cError || !sdk.cErrorType || typeof formula?.Calculate !== 'function') return false;

  const types = sdk.cElementType;
  const calculate = formula.Calculate;
  formula.Calculate = function (args, ...rest) {
    // The SDK applies the same numeric conversion to each scalar and
    // referenced value. Keep its arithmetic and array handling intact.
    const values: Operand[] = [];
    for (const arg of args) {
      if (arg.type === types.cell || arg.type === types.cell3D) {
        const value = arg.getValue() as Operand;
        if (value.type !== types.empty) values.push(value);
      } else if (arg.type === types.cellsRange || arg.type === types.cellsRange3D) {
        for (const value of arg.getValue() as Operand[]) {
          if (value.type !== types.empty) values.push(value);
        }
      } else {
        values.push(arg);
      }
    }
    if (values.length < 2 && values[0]?.type !== types.array) {
      return new sdk.cError(sdk.cErrorType.division_by_zero);
    }
    return calculate.call(this, values, ...rest);
  };
  frame.__ooStdevaGuarded = true;
  return true;
}
