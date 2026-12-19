/** Present the saved app arguments without changing the payload bound to the decision. */
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import type { AppAction } from "@bindu/contracts";

type Value = string | number | boolean | null | Value[] | { [key: string]: Value };

function label(key: string) {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/\bid\b/gi, "ID");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Keep every cell in its original position, including blanks and the first row of data. */
function CellTable({ rows }: { rows: Value[][] }) {
  const [expanded, setExpanded] = useState(false);
  const limit = 4;
  return <div className="space-y-1.5">
    <div className="overflow-x-auto rounded-lg border">
      <table aria-label="Proposed values" className="w-full text-left text-xs">
        <tbody className="divide-y">
          {(expanded ? rows : rows.slice(0, limit)).map((row, index) =>
            <tr key={index} className="divide-x even:bg-foreground/[0.025]">
              {row.map((cell, column) => <td key={column} className="min-w-12 px-2 py-2 align-top md:px-2.5">
                <div className="w-max max-w-48 whitespace-pre-wrap wrap-anywhere">
                  {cell === "" ? <span className="sr-only">Blank</span> : typeof cell === "boolean" ? String(cell).toUpperCase() : <PreviewValue value={cell}/>}
                </div>
              </td>)}
            </tr>)}
        </tbody>
      </table>
    </div>
    {rows.length > limit && <button type="button" aria-expanded={expanded} className="cursor-pointer text-xs font-medium hover:underline"
      onClick={() => setExpanded(!expanded)}>{expanded ? "Show fewer rows" : `Show all ${rows.length} rows`}</button>}
  </div>;
}

function PreviewValue({value}: {value: Value}) {
  if (value === null) return <span className="text-muted-foreground">Null</span>;
  if (value === "") return <span className="text-muted-foreground">Empty text</span>;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value !== "object") return <span className="whitespace-pre-wrap">{value}</span>;
  if (Array.isArray(value)) {
    if (!value.length) return "Empty list";
    if (value.every(Array.isArray)) return <CellTable rows={value}/>;
    return <ol className="list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">
      {value.map((item, index) => <li key={index}><PreviewValue value={item}/></li>)}
    </ol>;
  }
  const entries = Object.entries(value);
  if (!entries.length) return "No fields";
  return <dl className="space-y-2.5">
    {entries.map(([key, item]) => <div key={key} className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label(key)}</dt>
      <dd className={item && typeof item === "object" ? "border-l pl-3" : undefined}><PreviewValue value={item}/></dd>
    </div>)}
  </dl>;
}

/** Recognize Sheets destinations while keeping additional options visible for review. */
function SheetPreview({fields}: {fields: Record<string, Value>}) {
  const {spreadsheet_id, ranges, ...options} = fields;
  if (typeof spreadsheet_id !== "string" || !/^[\w-]+$/.test(spreadsheet_id)) {
    return <PreviewValue value={fields}/>;
  }
  return <>
    <div className="flex items-center justify-between gap-2 text-xs">
      <a href={`https://docs.google.com/spreadsheets/d/${spreadsheet_id}/edit`} target="_blank" rel="noreferrer"
        title={spreadsheet_id} className="inline-flex items-center gap-0.5 font-medium underline underline-offset-2">
        Open spreadsheet <ArrowUpRight className="size-3"/>
      </a>
      {Array.isArray(ranges) && ranges.length > 1 && <span className="text-muted-foreground">{ranges.length} ranges</span>}
    </div>
    {Array.isArray(ranges) && ranges.length > 0 ? ranges.map((range, index) => {
      if (!range || typeof range !== "object" || Array.isArray(range) || typeof range.sheet_name !== "string" ||
          typeof range.first_cell_location !== "string" || !Array.isArray(range.values)) {
        return <PreviewValue key={index} value={range}/>;
      }
      const {sheet_name, first_cell_location, values, ...extra} = range;
      return <div key={index} className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-1 text-xs">
          <p><strong className="font-medium">{sheet_name}</strong> · Starting at {first_cell_location}</p>
          {values.length > 0 && values.every(Array.isArray) && <span className="text-muted-foreground">
            {values.length} × {values.reduce((width, row) => Math.max(width, row.length), 0)}
          </span>}
        </div>
        <PreviewValue value={values}/>
        {Object.keys(extra).length > 0 && <PreviewValue value={extra}/>}
      </div>;
    }) : ranges !== undefined && <PreviewValue value={{ranges}}/>}
    {Object.keys(options).length > 0 && <PreviewValue value={options}/>}
  </>;
}

export function AppActionPreview({action}: {action: AppAction}) {
  let value: Value;
  try { value = JSON.parse(action.preview); }
  catch { value = action.preview; }
  return <div className="max-h-96 space-y-2.5 overflow-auto border-t pt-3 wrap-anywhere">
    {action.app === "googlesheets" && value && typeof value === "object" && !Array.isArray(value)
      ? <SheetPreview fields={value}/> : <PreviewValue value={value}/>}
  </div>;
}
