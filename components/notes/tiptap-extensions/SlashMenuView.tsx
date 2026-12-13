import React, {
  useState,
  useEffect,
  useMemo,
  useRef,
  useCallback,
  forwardRef,
  useImperativeHandle,
} from 'react';
import { TechnologyIcon } from '@memolab/ui/identity-icons';
import {
  Type, Heading1, Heading2, Heading3, List, ListOrdered,
  CheckSquare, ChevronRight, Code2, Lightbulb, Quote, Minus,
  Image as ImageIcon, FileText, Link2, Table as TableIcon,
  Bold, Italic, Strikethrough, Code, Highlighter, Underline,
  AlignLeft, AlignCenter, AlignRight, AlignJustify,
  Play, RemoveFormatting, Undo2, Redo2, Database, Gauge, Filter,
  FileSpreadsheet, BarChart3, LayoutGrid, Plus, Columns2, Columns3,
} from 'lucide-react';

export interface SlashMenuItem {
  title: string;
  description: string;
  icon: string;
  command: string;
  group?: string;
  keywords?: string[];
  attrs?: Record<string, unknown>;
}

interface SlashMenuViewProps {
  items: SlashMenuItem[];
  command: (item: SlashMenuItem) => void;
}

const ICON_MAP: Record<string, React.ReactNode> = {
  LayoutGrid: <LayoutGrid size={16} />,
  Columns2: <Columns2 size={16} />,
  Columns3: <Columns3 size={16} />,
  Plus: <Plus size={16} />,
  Play: <Play size={16} />,
  Type: <Type size={16} />,
  Heading1: <Heading1 size={16} />,
  Heading2: <Heading2 size={16} />,
  Heading3: <Heading3 size={16} />,
  List: <List size={16} />,
  ListOrdered: <ListOrdered size={16} />,
  CheckSquare: <CheckSquare size={16} />,
  ChevronRight: <ChevronRight size={16} />,
  Code2: <Code2 size={16} />,
  Code: <Code size={16} />,
  Lightbulb: <Lightbulb size={16} />,
  Quote: <Quote size={16} />,
  Minus: <Minus size={16} />,
  Image: <ImageIcon size={16} />,
  FileText: <FileText size={16} />,
  Link2: <Link2 size={16} />,
  Table: <TableIcon size={16} />,
  Bold: <Bold size={16} />,
  Italic: <Italic size={16} />,
  Strikethrough: <Strikethrough size={16} />,
  Highlighter: <Highlighter size={16} />,
  Underline: <Underline size={16} />,
  AlignLeft: <AlignLeft size={16} />,
  AlignCenter: <AlignCenter size={16} />,
  AlignRight: <AlignRight size={16} />,
  AlignJustify: <AlignJustify size={16} />,
  RemoveFormatting: <RemoveFormatting size={16} />,
  Undo2: <Undo2 size={16} />,
  Redo2: <Redo2 size={16} />,
  Database: <Database size={16} />,
  Gauge: <Gauge size={16} />,
  Filter: <Filter size={16} />,
  FileSpreadsheet: <FileSpreadsheet size={16} />,
  BarChart3: <BarChart3 size={16} />,
  Python: <TechnologyIcon name="python" size={16} />,
  PostgreSQL: <TechnologyIcon name="postgresql" size={16} />,
};

function groupItems(items: SlashMenuItem[]): Array<{ group: string; items: SlashMenuItem[] }> {
  const order: string[] = [];
  const map = new Map<string, SlashMenuItem[]>();
  for (const item of items) {
    const g = item.group || 'Blocks';
    if (!map.has(g)) {
      map.set(g, []);
      order.push(g);
    }
    map.get(g)!.push(item);
  }
  return order.map((group) => ({ group, items: map.get(group)! }));
}

export const SlashMenuView = forwardRef<
  { onKeyDown: (props: { event: KeyboardEvent }) => boolean },
  SlashMenuViewProps
>(({ items, command }, ref) => {
  const groups = useMemo(() => groupItems(items), [items]);
  const flatItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    itemRefs.current.length = flatItems.length;
    setSelectedIndex(0);
  }, [flatItems]);

  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  const selectItem = useCallback(
    (index: number) => {
      const item = flatItems[index];
      if (item) command(item);
    },
    [flatItems, command]
  );

  useImperativeHandle(
    ref,
    () => ({
      onKeyDown: ({ event }: { event: KeyboardEvent }) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSelectedIndex((prev) => Math.min(prev + 1, Math.max(0, flatItems.length - 1)));
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSelectedIndex((prev) => Math.max(prev - 1, 0));
          return true;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          selectItem(selectedIndex);
          return true;
        }
        return false;
      },
    }),
    [flatItems.length, selectItem, selectedIndex]
  );

  if (flatItems.length === 0) {
    return (
      <div
        ref={containerRef}
        className="w-72 max-w-full rounded-box border border-base-300 bg-base-100/95 backdrop-blur-md text-base-content shadow-xl p-3 animate-dropdown-in"
      >
        <div className="text-sm px-2 text-base-content/70">
          No results
        </div>
        <div className="text-xs px-2 mt-1 text-base-content/65">
          Try “heading”, “table”, “bold”, or a markdown shortcut like #
        </div>
      </div>
    );
  }

  let flatIndex = -1;

  return (
    <div
      ref={containerRef}
      className="w-80 max-w-full max-h-96 overflow-y-auto rounded-box border border-base-300 bg-base-100/95 backdrop-blur-md text-base-content shadow-xl animate-dropdown-in"
    >
      <div className="p-1.5">
        {groups.map(({ group, items: groupItemsList }) => (
          <div key={group} className="mb-1">
            <div className="px-2.5 py-1.5 text-ui-meta font-semibold uppercase tracking-wider text-base-content/65">
              {group}
            </div>
            {groupItemsList.map((item) => {
              flatIndex += 1;
              const idx = flatIndex;
              const selected = idx === selectedIndex;
              return (
                <button
                  key={`${item.command}-${item.title}`}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => command(item)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-field text-left cursor-pointer border-l-2 ${
                    selected
                      ? 'bg-primary/10 border-primary'
                      : 'bg-transparent border-transparent'
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-field flex items-center justify-center shrink-0 ${
                      selected
                        ? 'bg-primary/15 text-primary shadow-sm'
                        : 'bg-base-200 text-base-content/70'
                    }`}
                  >
                    {ICON_MAP[item.icon] || <Type size={16} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate text-base-content">
                      {item.title}
                    </div>
                    <div className="text-xs truncate text-base-content/70">
                      {item.description}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3 px-3 py-1.5 text-ui-meta border-t border-base-300 text-base-content/65 bg-base-100/95 backdrop-blur-md sticky bottom-0">
        <span>↑↓ navigate</span>
        <span>↵ run</span>
        <span>esc close</span>
        <span className="ml-auto">{items.length} commands</span>
      </div>
    </div>
  );
});

SlashMenuView.displayName = 'SlashMenuView';
