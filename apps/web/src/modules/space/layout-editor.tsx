'use client';

import type Konva from 'konva';
import { Armchair, Box, Package, Save, Square, Trash2, Type, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Group, Layer, Line, Rect, Stage, Text, Transformer } from 'react-konva';
import { toast } from 'sonner';
import {
  LAYOUT_MAX_SHAPES,
  LAYOUT_MAX_SIZE,
  LAYOUT_SHAPE_LABEL,
  LayoutColors,
  type LayoutShape,
  type LayoutShapeKind,
  type SpaceDto,
} from '@life-os/contracts';
import { errMsg } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/form';
import { Skeleton } from '@/components/ui/misc';
import { ErrorState } from '@/components/ui/states';
import { useSaveLayout, useSpaceLayout } from '@/lib/advanced-queries';
import { isApiError } from '@/lib/api';
import { useItems } from '@/lib/life-queries';

type Color = (typeof LayoutColors)[number];
/** 도형 색 (선은 그대로, 채움은 옅게). 이름은 글자로도 함께 보여 색만으로 구분하지 않는다 */
const COLOR_HEX: Record<Color, string> = {
  neutral: '#8a8f98',
  green: '#2f9e7a',
  blue: '#3b7dd8',
  amber: '#c98a12',
  red: '#d2493f',
  violet: '#7d5bd0',
};
const COLOR_LABEL: Record<Color, string> = { neutral: '회색', green: '초록', blue: '파랑', amber: '노랑', red: '빨강', violet: '보라' };
const GRID = 50; // cm
const SNAP = 5; // cm
const snap = (n: number) => Math.round(n / SNAP) * SNAP;
const newId = () => `s_${Math.random().toString(36).slice(2, 10)}`;

/** 화면 색(토큰)을 캔버스에 쓸 수 있는 값으로 */
function useCssColor(variable: string): string {
  const [color, setColor] = useState('#888');
  useEffect(() => {
    const read = () => setColor(getComputedStyle(document.documentElement).getPropertyValue(variable).trim() || '#888');
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    return () => obs.disconnect();
  }, [variable]);
  return color;
}

/** cm 입력: 타이핑 중엔 그대로 두고, 벗어날 때 범위로 맞춰 반영 */
function CmInput({ value, min, max, onCommit, ...p }: { value: number; min: number; max: number; onCommit: (n: number) => void; id: string; 'aria-describedby'?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.max(min, Math.min(max, Math.round(Number(text) || min)));
    setText(String(n));
    if (n !== value) onCommit(n);
  };
  return <Input {...p} type="number" inputMode="numeric" min={min} max={max} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), commit())} />;
}

const DEFAULTS: Record<LayoutShapeKind, Pick<LayoutShape, 'w' | 'h' | 'color' | 'label'>> = {
  furniture: { w: 120, h: 60, color: 'neutral', label: '가구' },
  zone: { w: 150, h: 150, color: 'green', label: '구역' },
  item: { w: 30, h: 30, color: 'blue', label: '' },
  label: { w: 100, h: 30, color: 'neutral', label: '메모' },
};

/**
 * 장소 2D 배치도 편집기 (Konva). 단위는 cm, 5cm 단위로 맞춘다.
 * 저장은 낙관적 잠금: 다른 사람이 먼저 저장했으면 409 → 다시 불러오기 안내.
 */
export default function LayoutEditor({ space, spaces, writable }: { space: SpaceDto; spaces: SpaceDto[]; writable: boolean }) {
  const { workspace, modules } = useWorkspaceContext();
  const inventoryOn = modules.some((m) => m.key === 'inventory' && m.enabled);
  const layout = useSpaceLayout(workspace.id, space.id);
  const save = useSaveLayout(workspace.id, space.id);
  const items = useItems(workspace.id, { spaceId: space.id }, inventoryOn && writable);
  const [shapes, setShapes] = useState<LayoutShape[]>([]);
  const [size, setSize] = useState({ width: 400, height: 300 });
  const [version, setVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pickItem, setPickItem] = useState(false);
  const [conflict, setConflict] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const shapeRefs = useRef(new Map<string, Konva.Group>());
  const [boxWidth, setBoxWidth] = useState(600);
  const fg = useCssColor('--fg');
  const muted = useCssColor('--fg-subtle');
  const border = useCssColor('--border');
  const surface = useCssColor('--surface');
  const accent = useCssColor('--accent');

  // 불러온 값으로 초기화 (저장 직후에도 서버 값으로 맞춘다)
  useEffect(() => {
    if (!layout.data || dirty) return;
    setShapes(layout.data.shapes);
    setSize({ width: layout.data.width, height: layout.data.height });
    setVersion(layout.data.version);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 서버 값이 바뀔 때만
  }, [layout.data]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxWidth(Math.max(240, Math.floor(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout.isLoading]);

  useEffect(() => {
    const tr = trRef.current;
    if (!tr) return;
    const node = selectedId ? shapeRefs.current.get(selectedId) : undefined;
    tr.nodes(node && writable ? [node] : []);
    // 옮기기·저장으로 도형 위치가 바뀌면 손잡이도 다시 맞춘다
    tr.forceUpdate();
    tr.getLayer()?.batchDraw();
  }, [selectedId, shapes, writable]);

  const scale = boxWidth / size.width;
  const stageHeight = Math.round(size.height * scale);
  const selected = shapes.find((s) => s.id === selectedId) ?? null;
  const itemList = useMemo(() => items.data?.pages.flatMap((p) => p.items) ?? [], [items.data]);
  const itemNames = useMemo(() => {
    const names: Record<string, string> = { ...(layout.data?.itemNames ?? {}) };
    for (const i of itemList) names[i.id] = i.name;
    return names;
  }, [layout.data, itemList]);
  const children = spaces.filter((s) => s.parentId === space.id);
  const spaceNames = useMemo(() => Object.fromEntries(spaces.map((s) => [s.id, s.name])), [spaces]);

  const update = (id: string, patch: Partial<LayoutShape>) => {
    setShapes((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    setDirty(true);
  };

  const add = (kind: LayoutShapeKind, itemId: string | null = null) => {
    if (shapes.length >= LAYOUT_MAX_SHAPES) return toast.error(`도형은 ${LAYOUT_MAX_SHAPES}개까지 둘 수 있습니다`);
    const d = DEFAULTS[kind];
    const shape: LayoutShape = {
      id: newId(),
      kind,
      x: snap(size.width / 2 - d.w / 2),
      y: snap(size.height / 2 - d.h / 2),
      w: d.w,
      h: d.h,
      rotation: 0,
      label: kind === 'item' ? '' : d.label,
      color: d.color,
      itemId,
      spaceId: null,
    };
    setShapes((list) => [...list, shape]);
    setSelectedId(shape.id);
    setDirty(true);
  };

  const remove = (id: string) => {
    setShapes((list) => list.filter((s) => s.id !== id));
    setSelectedId(null);
    setDirty(true);
  };

  const reload = async () => {
    setDirty(false);
    setConflict(false);
    setSelectedId(null);
    const r = await layout.refetch();
    if (r.data) {
      setShapes(r.data.shapes);
      setSize({ width: r.data.width, height: r.data.height });
      setVersion(r.data.version);
    }
  };

  const submit = () => {
    save.mutate(
      { width: size.width, height: size.height, shapes, version },
      {
        onSuccess: (d) => {
          setDirty(false);
          setVersion(d.version);
          setShapes(d.shapes);
          toast.success('배치도를 저장했습니다');
        },
        onError: (e) => {
          if (isApiError(e) && e.code === 'VERSION_CONFLICT') setConflict(true);
          else toast.error(errMsg(e, '저장하지 못했습니다'));
        },
      },
    );
  };

  // 키보드: 선택한 도형 지우기·옮기기
  useEffect(() => {
    if (!writable) return;
    const onKey = (e: KeyboardEvent) => {
      if (!selectedId || (e.target as HTMLElement).closest('input, select, textarea')) return;
      const s = shapes.find((x) => x.id === selectedId);
      if (!s) return;
      const step = e.shiftKey ? 50 : SNAP;
      if (e.key === 'Delete' || e.key === 'Backspace') (e.preventDefault(), remove(s.id));
      else if (e.key === 'ArrowLeft') (e.preventDefault(), update(s.id, { x: s.x - step }));
      else if (e.key === 'ArrowRight') (e.preventDefault(), update(s.id, { x: s.x + step }));
      else if (e.key === 'ArrowUp') (e.preventDefault(), update(s.id, { y: s.y - step }));
      else if (e.key === 'ArrowDown') (e.preventDefault(), update(s.id, { y: s.y + step }));
      else if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (layout.isLoading) return <Skeleton className="h-72" />;
  if (layout.error) return <ErrorState message={layout.error.message} onRetry={() => void layout.refetch()} />;

  const grid: number[][] = [];
  for (let x = GRID; x < size.width; x += GRID) grid.push([x, 0, x, size.height]);
  for (let y = GRID; y < size.height; y += GRID) grid.push([0, y, size.width, y]);
  const fontSize = 12 / scale;

  return (
    <div className="flex flex-col gap-3">
      {writable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => add('furniture')}>
            <Armchair /> 가구
          </Button>
          <Button size="sm" variant="secondary" onClick={() => add('zone')}>
            <Square /> 구역
          </Button>
          <Button size="sm" variant="secondary" onClick={() => add('label')}>
            <Type /> 글자
          </Button>
          {inventoryOn && (
            <Button size="sm" variant="secondary" onClick={() => setPickItem((v) => !v)} aria-expanded={pickItem}>
              <Package /> 물건
            </Button>
          )}
          <span className="ml-auto flex items-center gap-2">
            {dirty && <span className="text-[12px] text-fg-muted">저장 안 됨</span>}
            {dirty && version > 0 && (
              <Button size="sm" variant="ghost" onClick={() => void reload()}>
                <Undo2 /> 되돌리기
              </Button>
            )}
            <Button size="sm" onClick={submit} loading={save.isPending} disabled={!dirty}>
              <Save /> 저장
            </Button>
          </span>
        </div>
      )}
      {conflict && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-warning bg-warning-soft px-3 py-2 text-[13px]">
          다른 멤버가 먼저 배치도를 바꿨습니다. 최신 배치도를 불러온 뒤 다시 편집하세요.
          <Button size="sm" variant="secondary" className="ml-auto" onClick={() => void reload()}>
            최신 불러오기
          </Button>
        </div>
      )}
      {pickItem && writable && (
        <div className="rounded-md border border-border p-2">
          {!itemList.length ? (
            <p className="px-1 text-[13px] text-fg-muted">이 장소에 등록된 물건이 없습니다. 물건 모듈에서 위치를 이 장소로 정하면 여기 나타납니다.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {itemList.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  className="rounded-md border border-border px-2 py-1 text-[13px] hover:bg-surface-2"
                  onClick={() => (add('item', i.id), setPickItem(false))}
                >
                  {i.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div ref={wrapRef} className="w-full overflow-hidden rounded-md border border-border bg-surface" style={{ touchAction: 'none' }}>
        <Stage
          width={boxWidth}
          height={stageHeight}
          scaleX={scale}
          scaleY={scale}
          onMouseDown={(e) => e.target === e.target.getStage() && setSelectedId(null)}
          onTouchStart={(e) => e.target === e.target.getStage() && setSelectedId(null)}
          aria-label={`${space.name} 배치도`}
        >
          <Layer listening={false}>
            {grid.map((pts, i) => (
              <Line key={i} points={pts} stroke={border} strokeWidth={1} strokeScaleEnabled={false} />
            ))}
          </Layer>
          <Layer>
            {shapes.map((s) => {
              const hex = COLOR_HEX[s.color];
              const name = s.kind === 'item' ? (s.itemId ? itemNames[s.itemId] : null) ?? '(볼 수 없는 물건)' : s.label;
              const sub = s.spaceId ? spaceNames[s.spaceId] : null;
              const isSel = s.id === selectedId;
              return (
                <Group
                  key={s.id}
                  id={s.id}
                  ref={(node) => {
                    if (node) shapeRefs.current.set(s.id, node);
                    else shapeRefs.current.delete(s.id);
                  }}
                  x={s.x}
                  y={s.y}
                  rotation={s.rotation}
                  draggable={writable}
                  onMouseDown={() => setSelectedId(s.id)}
                  onTap={() => setSelectedId(s.id)}
                  onDragEnd={(e) => update(s.id, { x: snap(e.target.x()), y: snap(e.target.y()) })}
                  onTransformEnd={(e) => {
                    const node = e.target;
                    const w = Math.max(5, snap(s.w * node.scaleX()));
                    const h = Math.max(5, snap(s.h * node.scaleY()));
                    node.scaleX(1);
                    node.scaleY(1);
                    update(s.id, { x: snap(node.x()), y: snap(node.y()), w, h, rotation: Math.round(node.rotation()) % 360 });
                  }}
                >
                  {s.kind !== 'label' && (
                    <Rect
                      width={s.w}
                      height={s.h}
                      fill={s.kind === 'zone' ? `${hex}1f` : s.kind === 'item' ? `${hex}40` : `${hex}2e`}
                      stroke={isSel ? accent : hex}
                      strokeWidth={isSel ? 2 : s.kind === 'zone' ? 1 : 1.5}
                      dash={s.kind === 'zone' ? [6, 4] : undefined}
                      cornerRadius={s.kind === 'item' ? Math.min(s.w, s.h) / 2 : 4 / scale}
                      strokeScaleEnabled={false}
                    />
                  )}
                  {s.kind === 'label' && isSel && <Rect width={s.w} height={s.h} stroke={accent} strokeWidth={1} dash={[4, 3]} strokeScaleEnabled={false} />}
                  <Text
                    text={sub ? `${name}\n→ ${sub}` : name}
                    width={s.kind === 'item' ? Math.max(s.w, 160 / scale) : s.w}
                    height={s.kind === 'item' ? undefined : s.h}
                    x={s.kind === 'item' ? s.w / 2 - Math.max(s.w, 160 / scale) / 2 : 0}
                    y={s.kind === 'item' ? s.h + 2 / scale : 0}
                    align="center"
                    verticalAlign={s.kind === 'item' ? 'top' : 'middle'}
                    fontSize={s.kind === 'label' ? fontSize * 1.15 : fontSize}
                    fill={s.kind === 'label' ? fg : s.kind === 'zone' ? muted : fg}
                    padding={2 / scale}
                    ellipsis
                    wrap="word"
                    listening={false}
                  />
                </Group>
              );
            })}
            <Transformer
              ref={trRef}
              rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
              anchorSize={10}
              borderStroke={accent}
              anchorStroke={accent}
              anchorFill={surface}
              ignoreStroke
              boundBoxFunc={(oldBox, box) => (box.width < 5 * scale || box.height < 5 * scale ? oldBox : box)}
            />
          </Layer>
        </Stage>
      </div>
      <p className="text-[12px] text-fg-subtle">
        {`${size.width / 100}m × ${size.height / 100}m · 격자 ${GRID}cm`}
        {writable && ' · 끌어서 옮기고 모서리로 크기·방향을 바꿉니다. 방향키로 5cm씩 옮기고 Delete로 지웁니다'}
        {layout.data?.updatedByName && !dirty ? ` · 마지막 저장 ${layout.data.updatedByName}` : ''}
      </p>

      {writable && (
        <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
          {selected ? (
            <>
              <p className="text-[13px] font-medium sm:col-span-2">
                {LAYOUT_SHAPE_LABEL[selected.kind]} {selected.kind === 'item' && selected.itemId ? `· ${itemNames[selected.itemId] ?? ''}` : ''}
              </p>
              {selected.kind !== 'item' && (
                <Field label="이름">{(p) => <Input {...p} value={selected.label} maxLength={40} onChange={(e) => update(selected.id, { label: e.target.value })} />}</Field>
              )}
              <Field label="색">
                {(p) => (
                  <Select {...p} value={selected.color} onChange={(e) => update(selected.id, { color: e.target.value as Color })}>
                    {LayoutColors.map((c) => (
                      <option key={c} value={c}>
                        {COLOR_LABEL[c]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="가로 (cm)">
                  {(p) => <CmInput {...p} min={5} max={LAYOUT_MAX_SIZE} value={selected.w} onCommit={(w) => update(selected.id, { w })} />}
                </Field>
                <Field label="세로 (cm)">
                  {(p) => <CmInput {...p} min={5} max={LAYOUT_MAX_SIZE} value={selected.h} onCommit={(h) => update(selected.id, { h })} />}
                </Field>
              </div>
              {selected.kind !== 'item' && children.length > 0 && (
                <Field label="하위 장소 연결" hint="수납장처럼 안에 물건을 두는 곳">
                  {(p) => (
                    <Select {...p} value={selected.spaceId ?? ''} onChange={(e) => update(selected.id, { spaceId: e.target.value || null })}>
                      <option value="">없음</option>
                      {children.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              )}
              <div className="flex items-end sm:col-span-2">
                <Button size="sm" variant="danger-ghost" onClick={() => remove(selected.id)}>
                  <Trash2 /> 도형 지우기
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="flex items-center gap-1.5 text-[13px] font-medium sm:col-span-2">
                <Box className="size-4 text-fg-muted" aria-hidden /> 방 크기
              </p>
              <Field label="가로 (cm)">
                {(p) => <CmInput {...p} min={100} max={LAYOUT_MAX_SIZE} value={size.width} onCommit={(width) => (setSize((sz) => ({ ...sz, width })), setDirty(true))} />}
              </Field>
              <Field label="세로 (cm)">
                {(p) => <CmInput {...p} min={100} max={LAYOUT_MAX_SIZE} value={size.height} onCommit={(height) => (setSize((sz) => ({ ...sz, height })), setDirty(true))} />}
              </Field>
              <p className="text-[12px] text-fg-subtle sm:col-span-2">도형을 누르면 이름·색·크기를 바꿀 수 있습니다.</p>
            </>
          )}
        </div>
      )}
      {!writable && !shapes.length && <p className="text-[13px] text-fg-muted">아직 그린 배치도가 없습니다.</p>}
    </div>
  );
}
