'use client';

import { Car, Fuel, Pencil, Plus, Trash2, Wrench } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  formatMoney,
  isElectric,
  parseMoneyInput,
  VEHICLE_FUEL_LABEL,
  VEHICLE_LOG_KIND_LABEL,
  VehicleFuels,
  VehicleLogKinds,
  type VehicleDetailDto,
  type VehicleDto,
  type VehicleFuel,
  type VehicleLogKind,
} from '@life-os/contracts';
import { MonthBars } from '@/components/life/charts';
import { dueLabel, errMsg, ListBox, ModuleHeader, Money, MoneyInput, RowsSkeleton, shortDate, useOpenParam, useWorkspaceToday } from '@/components/life/shared';
import { useWorkspaceContext } from '@/components/shell/workspace-context';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form';
import { Badge, Skeleton, Switch } from '@/components/ui/misc';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useVehicle, useVehicleMutations, useVehicles } from '@/lib/advanced-queries';
import { cn } from '@/lib/utils';

const economyUnit = (fuel: VehicleFuel) => (isElectric(fuel) ? 'km/kWh' : 'km/L');
const fuelUnit = (fuel: VehicleFuel) => (isElectric(fuel) ? 'kWh' : 'L');
const km = (n: number) => `${n.toLocaleString('ko-KR')}km`;

export function VehiclePage() {
  const { workspace, can } = useWorkspaceContext();
  const writable = can('data.write');
  const { data, isLoading, error, refetch } = useVehicles(workspace.id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<VehicleDto | 'new' | null>(null);
  useOpenParam((id) => setSelectedId(id), !!data);
  const selected = selectedId ?? data?.[0]?.id ?? null;

  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <ModuleHeader
        title="자동차"
        description="주유·정비 비용과 연비, 검사·보험 만료일. 비용은 재정 모듈이 켜져 있으면 지출로도 기록됩니다"
        actions={
          writable && (
            <Button size="sm" onClick={() => setEditing('new')}>
              <Plus /> 자동차 등록
            </Button>
          )
        }
      />
      {isLoading ? (
        <RowsSkeleton rows={2} />
      ) : error ? (
        <ErrorState message={error.message} onRetry={() => void refetch()} />
      ) : !data!.length ? (
        <EmptyState
          icon={Car}
          title="등록한 자동차가 없습니다"
          description="자동차를 등록하면 주유·정비 기록으로 연비와 유지비를 계산하고, 검사·보험 만료를 알려 줍니다."
          action={writable ? <Button size="sm" onClick={() => setEditing('new')}><Plus /> 자동차 등록</Button> : undefined}
        />
      ) : (
        <>
          {data!.length > 1 && (
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="자동차">
              {data!.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  role="tab"
                  aria-selected={v.id === selected}
                  onClick={() => setSelectedId(v.id)}
                  className={cn('rounded-md border px-3 py-1.5 text-sm', v.id === selected ? 'border-accent bg-accent-soft text-accent' : 'border-border hover:bg-surface-2')}
                >
                  {v.name}
                </button>
              ))}
            </div>
          )}
          {selected && <VehicleDetail id={selected} writable={writable} onEdit={(v) => setEditing(v)} onDeleted={() => setSelectedId(null)} />}
        </>
      )}
      {editing && <VehicleDialog vehicle={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(v) => setSelectedId(v.id)} />}
    </div>
  );
}

function DueBadge({ label, date }: { label: string; date: string | null }) {
  const today = useWorkspaceToday();
  if (!date) return null;
  const due = dueLabel(date, today);
  const days = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
  return <Badge tone={days < 0 ? 'danger' : days <= 30 ? 'warning' : 'neutral'}>{`${label} ${days > 7 ? `${shortDate(date)}까지` : due.text}`}</Badge>;
}

function VehicleDetail({ id, writable, onEdit, onDeleted }: { id: string; writable: boolean; onEdit: (v: VehicleDto) => void; onDeleted: () => void }) {
  const { workspace, base } = useWorkspaceContext();
  const { data: v, isLoading, error, refetch } = useVehicle(workspace.id, id);
  const m = useVehicleMutations(workspace.id);
  const [logging, setLogging] = useState(false);
  const [cycle, setCycle] = useState(false);
  if (isLoading) return <Skeleton className="h-64" />;
  if (error) return <ErrorState message={error.message} onRetry={() => void refetch()} />;
  if (!v) return null;
  const money = (n: number) => formatMoney(n, workspace.currency);

  return (
    <section aria-labelledby="vehicle-title" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="vehicle-title" className="text-heading">
            {v.name} {v.archived && <Badge>보관됨</Badge>}
          </h2>
          <p className="text-[13px] text-fg-muted">{[v.plate, VEHICLE_FUEL_LABEL[v.fuel], `주행 ${km(v.odometer)}`].filter(Boolean).join(' · ')}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <DueBadge label="검사" date={v.inspectionDueOn} />
            <DueBadge label="보험" date={v.insuranceDueOn} />
          </div>
        </div>
        {writable && (
          <div className="flex flex-wrap gap-2">
            {!v.archived && (
              <Button size="sm" onClick={() => setLogging(true)}>
                <Fuel /> 기록
              </Button>
            )}
            {!v.archived && (
              <Button size="sm" variant="secondary" onClick={() => setCycle(true)}>
                <Wrench /> 교체 주기
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => onEdit(v)}>
              <Pencil /> 수정
            </Button>
          </div>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['평균 연비', v.averageEconomy !== null ? `${v.averageEconomy} ${economyUnit(v.fuel)}` : '—', '가득 주유 2번 이상 기록하면 계산'],
          ['올해 유지비', money(v.costThisYear), null],
          ['기록된 주행', v.stats.distance ? km(v.stats.distance) : '—', null],
          ['km당 비용', v.stats.costPerKm !== null ? money(v.stats.costPerKm) : '—', null],
        ].map(([label, value, hint]) => (
          <div key={label} className="rounded-lg border border-border bg-surface p-3">
            <dt className="text-[12px] text-fg-muted">{label}</dt>
            <dd className="mt-0.5 text-base font-semibold tabular" title={hint ?? undefined}>
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="vehicle-cost" className="rounded-lg border border-border bg-surface p-4">
        <h3 id="vehicle-cost" className="mb-8 text-[13px] font-medium text-fg-muted">
          최근 12개월 유지비
        </h3>
        <MonthBars
          bars={v.stats.monthly.map((r) => ({ label: `${Number(r.month.slice(5))}월`, value: r.fuel + r.service + r.other }))}
          format={money}
          detail={(i) => {
            const r = v.stats.monthly[i]!;
            return `주유 ${money(r.fuel)} · 정비 ${money(r.service)} · 기타 ${money(r.other)}`;
          }}
          ariaLabel="최근 12개월 월별 유지비"
        />
      </section>

      {v.maintenance.length > 0 && (
        <section aria-labelledby="vehicle-cycles">
          <h3 id="vehicle-cycles" className="mb-2 text-[13px] font-medium text-fg-muted">
            교체 주기 (유지보수)
          </h3>
          <ListBox>
            {v.maintenance.map((r) => (
              <li key={r.id}>
                <Link href={`${base}/m/maintenance?open=${r.id}`} className="flex items-center gap-3 px-3 py-2.5 hover:bg-surface-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{r.title}</span>
                  <span className="text-[12px] text-fg-muted">{r.subtitle}</span>
                </Link>
              </li>
            ))}
          </ListBox>
        </section>
      )}

      <section aria-labelledby="vehicle-logs">
        <h3 id="vehicle-logs" className="mb-2 text-[13px] font-medium text-fg-muted">
          기록
        </h3>
        {!v.logs.length ? (
          <p className="text-[13px] text-fg-subtle">주유·정비 기록이 없습니다.</p>
        ) : (
          <ListBox>
            {v.logs.map((l) => (
              <li key={l.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge>{VEHICLE_LOG_KIND_LABEL[l.kind]}</Badge>
                    <span className="tabular">{shortDate(l.loggedOn)}</span>
                    {l.economy !== null && (
                      <span className="text-[12px] text-accent">
                        {l.economy} {economyUnit(v.fuel)}
                      </span>
                    )}
                  </p>
                  <p className="truncate text-[12px] text-fg-muted">
                    {[
                      l.odometer !== null && km(l.odometer),
                      l.fuelAmount && `${Math.round(l.fuelAmount / 100) / 10}${fuelUnit(v.fuel)}${l.kind === 'FUEL' && !l.fullTank ? ' (부분)' : ''}`,
                      l.note,
                      l.createdByName,
                      l.transactionId && '재정 지출 기록됨',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {l.cost !== null && <Money value={l.cost} className="text-sm" />}
                {writable && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="기록 삭제"
                    onClick={() => {
                      if (!confirm(l.transactionId ? '이 기록을 삭제할까요? 재정에 기록된 지출은 취소 처리됩니다.' : '이 기록을 삭제할까요?')) return;
                      m.removeLog.mutate({ vehicleId: v.id, logId: l.id }, { onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')) });
                    }}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ListBox>
        )}
      </section>

      {writable && (
        <div>
          <Button
            variant="danger-ghost"
            size="sm"
            loading={m.remove.isPending}
            onClick={() => {
              if (!confirm(`'${v.name}'을(를) 삭제할까요? 기록도 함께 삭제됩니다. (재정 지출은 남습니다)`)) return;
              m.remove.mutate(v.id, { onSuccess: () => (toast.success('삭제했습니다'), onDeleted()), onError: (e) => toast.error(errMsg(e, '삭제하지 못했습니다')) });
            }}
          >
            <Trash2 /> 자동차 삭제
          </Button>
        </div>
      )}

      {logging && <LogDialog vehicle={v} onClose={() => setLogging(false)} />}
      {cycle && <CycleDialog vehicle={v} onClose={() => setCycle(false)} />}
    </section>
  );
}

function VehicleDialog({ vehicle, onClose, onSaved }: { vehicle: VehicleDto | null; onClose: () => void; onSaved: (v: VehicleDto) => void }) {
  const { workspace } = useWorkspaceContext();
  const m = useVehicleMutations(workspace.id);
  const [name, setName] = useState(vehicle?.name ?? '');
  const [plate, setPlate] = useState(vehicle?.plate ?? '');
  const [fuel, setFuel] = useState<VehicleFuel>(vehicle?.fuel ?? 'GASOLINE');
  const [odometer, setOdometer] = useState(vehicle ? String(vehicle.odometer) : '');
  const [inspection, setInspection] = useState(vehicle?.inspectionDueOn ?? '');
  const [insurance, setInsurance] = useState(vehicle?.insuranceDueOn ?? '');
  const [error, setError] = useState<string>();

  const submit = () => {
    if (!name.trim()) return setError('이름을 입력하세요');
    const odo = Number(odometer || 0);
    if (!vehicle && (!Number.isInteger(odo) || odo < 0)) return setError('주행거리를 확인하세요');
    m.save.mutate(
      {
        id: vehicle?.id,
        name: name.trim(),
        plate: plate.trim() || null,
        fuel,
        ...(vehicle ? {} : { odometer: odo }),
        inspectionDueOn: inspection || null,
        insuranceDueOn: insurance || null,
      },
      { onSuccess: (v) => (toast.success(vehicle ? '저장했습니다' : '등록했습니다'), onSaved(v), onClose()), onError: (e) => setError(errMsg(e, '저장하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={vehicle ? `${vehicle.name} 수정` : '자동차 등록'}
        footer={
          <>
            {vehicle && (
              <Button
                variant="secondary"
                className="mr-auto"
                onClick={() => m.save.mutate({ id: vehicle.id, archived: !vehicle.archived }, { onSuccess: () => (toast.success(vehicle.archived ? '다시 사용합니다' : '보관했습니다'), onClose()) })}
              >
                {vehicle.archived ? '보관 해제' : '보관'}
              </Button>
            )}
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.save.isPending}>
              저장
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="이름">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="예: 우리 차" autoFocus={!vehicle} />}</Field>
            <Field label="차량 번호">{(p) => <Input {...p} value={plate} onChange={(e) => setPlate(e.target.value)} maxLength={20} placeholder="선택" />}</Field>
            <Field label="연료">
              {(p) => (
                <Select {...p} value={fuel} onChange={(e) => setFuel(e.target.value as VehicleFuel)}>
                  {VehicleFuels.map((f) => (
                    <option key={f} value={f}>
                      {VEHICLE_FUEL_LABEL[f]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            {!vehicle && (
              <Field label="현재 주행거리 (km)">
                {(p) => <Input {...p} type="number" inputMode="numeric" min={0} value={odometer} onChange={(e) => setOdometer(e.target.value)} placeholder="0" />}
              </Field>
            )}
            <Field label="정기 검사 만료일">{(p) => <Input {...p} type="date" value={inspection} onChange={(e) => setInspection(e.target.value)} />}</Field>
            <Field label="보험 만료일">{(p) => <Input {...p} type="date" value={insurance} onChange={(e) => setInsurance(e.target.value)} />}</Field>
          </div>
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LogDialog({ vehicle, onClose }: { vehicle: VehicleDetailDto; onClose: () => void }) {
  const { workspace, modules } = useWorkspaceContext();
  const financeOn = modules.some((mod) => mod.key === 'finance' && mod.enabled);
  const today = useWorkspaceToday();
  const m = useVehicleMutations(workspace.id);
  const [kind, setKind] = useState<VehicleLogKind>('FUEL');
  const [loggedOn, setLoggedOn] = useState(today);
  const [odometer, setOdometer] = useState('');
  const [cost, setCost] = useState('');
  const [amount, setAmount] = useState('');
  const [fullTank, setFullTank] = useState(true);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();

  const submit = () => {
    const odo = odometer ? Number(odometer) : null;
    if (odo !== null && (!Number.isInteger(odo) || odo < 0)) return setError('주행거리를 확인하세요');
    const minor = cost ? parseMoneyInput(cost, workspace.currency) : null;
    if (cost && !minor) return setError('금액을 확인하세요');
    const liters = amount ? Number(amount.replace(',', '.')) : null;
    if (kind === 'FUEL' && (!liters || liters <= 0)) return setError(`주유량(${fuelUnit(vehicle.fuel)})을 입력하세요`);
    m.addLog.mutate(
      {
        vehicleId: vehicle.id,
        kind,
        loggedOn,
        odometer: odo,
        cost: minor,
        fuelAmount: kind === 'FUEL' && liters ? Math.round(liters * 1000) : null,
        fullTank,
        note: note.trim() || null,
      },
      { onSuccess: () => (toast.success('기록했습니다'), onClose()), onError: (e) => setError(errMsg(e, '기록하지 못했습니다')) },
    );
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title={`${vehicle.name} 기록`}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.addLog.isPending}>
              기록
            </Button>
          </>
        }
      >
        <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
          <div className="flex gap-2" role="radiogroup" aria-label="기록 종류">
            {VehicleLogKinds.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={cn('flex-1 rounded-md border px-3 py-2 text-sm', kind === k ? 'border-accent bg-accent-soft text-accent' : 'border-border hover:bg-surface-2')}
              >
                {VEHICLE_LOG_KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="날짜">{(p) => <Input {...p} type="date" value={loggedOn} max={today} onChange={(e) => setLoggedOn(e.target.value)} />}</Field>
            <Field label="주행거리 (km)" hint={`지금 ${km(vehicle.odometer)}`}>
              {(p) => <Input {...p} type="number" inputMode="numeric" min={0} value={odometer} onChange={(e) => setOdometer(e.target.value)} placeholder="선택" />}
            </Field>
            {kind === 'FUEL' && (
              <Field label={`주유량 (${fuelUnit(vehicle.fuel)})`}>
                {(p) => <Input {...p} type="number" inputMode="decimal" step={0.01} min={0} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="40" />}
              </Field>
            )}
            <Field label="비용" hint={financeOn ? '재정에 지출로도 기록됩니다' : undefined}>
              {(p) => <MoneyInput {...p} value={cost} onValueChange={setCost} placeholder={kind === 'FUEL' ? '' : '선택'} />}
            </Field>
          </div>
          {kind === 'FUEL' && (
            <label className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5 text-sm">
              가득 채움 (연비 계산 기준)
              <Switch checked={fullTank} onCheckedChange={setFullTank} label="가득 채움" />
            </label>
          )}
          <Field label="메모">{(p) => <Input {...p} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder={kind === 'SERVICE' ? '예: 엔진오일 교체' : '선택'} />}</Field>
          {error && (
            <p className="text-[13px] text-danger" role="alert">
              {error}
            </p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CycleDialog({ vehicle, onClose }: { vehicle: VehicleDetailDto; onClose: () => void }) {
  const { workspace, modules } = useWorkspaceContext();
  const maintenanceOn = modules.some((mod) => mod.key === 'maintenance' && mod.enabled);
  const m = useVehicleMutations(workspace.id);
  const [name, setName] = useState('');
  const [count, setCount] = useState('6');
  const [unit, setUnit] = useState<'MONTH' | 'YEAR'>('MONTH');
  const [error, setError] = useState<string>();
  const submit = () => {
    const n = Number(count);
    if (!name.trim()) return setError('항목 이름을 입력하세요');
    if (!Number.isInteger(n) || n < 1 || n > 365) return setError('주기를 확인하세요');
    m.addMaintenance.mutate(
      { vehicleId: vehicle.id, name: name.trim(), intervalUnit: unit, intervalCount: n },
      { onSuccess: (r) => (toast.success(`'${r.title}' 교체 주기를 만들었습니다`), onClose()), onError: (e) => setError(errMsg(e, '만들지 못했습니다')) },
    );
  };
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        title="소모품 교체 주기"
        description="유지보수 항목으로 만들어 예정일을 관리하고 이 자동차와 연결합니다"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>
              취소
            </Button>
            <Button onClick={submit} loading={m.addMaintenance.isPending} disabled={!maintenanceOn}>
              만들기
            </Button>
          </>
        }
      >
        {!maintenanceOn ? (
          <p className="text-[13px] text-fg-muted">유지보수 모듈이 꺼져 있습니다. 모듈 관리에서 켜면 교체 주기를 만들 수 있습니다.</p>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={(e) => (e.preventDefault(), submit())}>
            <Field label="항목">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={30} placeholder="예: 엔진오일" autoFocus />}</Field>
            <Field label="주기">
              {(p) => (
                <div className="flex gap-2">
                  <Input {...p} type="number" min={1} max={365} inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} className="w-20" />
                  <Select value={unit} onChange={(e) => setUnit(e.target.value as 'MONTH' | 'YEAR')} aria-label="주기 단위">
                    <option value="MONTH">개월</option>
                    <option value="YEAR">년</option>
                  </Select>
                </div>
              )}
            </Field>
            {error && (
              <p className="text-[13px] text-danger" role="alert">
                {error}
              </p>
            )}
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
