import { Bell, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { errorMessage } from '../api/client'
import { alertApi } from '../api/endpoints'
import type { Alert, AlertRule, RuleType } from '../api/types'
import { Badge } from '../components/ui/Badge'
import { Button } from '../components/ui/Button'
import { Card, CardHeader, PageHeader } from '../components/ui/Card'
import { Input, Select, Toggle } from '../components/ui/Field'
import { Modal } from '../components/ui/Modal'
import { EmptyState, ErrorState, Loading, Notice } from '../components/ui/States'
import { Table, Td, Th } from '../components/ui/Table'
import { Tabs } from '../components/ui/Tabs'
import { useWorkspace } from '../context/workspace'
import { useAsync, useInterval } from '../hooks/useAsync'
import {
  describeRule,
  MAX_WINDOW_SECONDS,
  RULE_LABEL,
  splitWindow,
  WINDOW_UNIT_SECONDS,
  type WindowUnit,
} from '../lib/behaviour'
import { formatDateTime, formatRelative } from '../lib/format'
import { NEW_ALERT_EVENT } from '../lib/sound'

export default function Alerts() {
  return (
    <div>
      <PageHeader title="Alerts" />
      <div className="flex flex-col gap-6">
        <AlertList />
        <RuleSettings />
      </div>
    </div>
  )
}

function AlertList() {
  const { workspace } = useWorkspace()
  const [tab, setTab] = useState<'open' | 'acknowledged'>('open')
  const { data, error, loading, reload, mutate } = useAsync(() => alertApi.list(workspace.id), [workspace.id])
  useInterval(reload, 30_000)
  useEffect(() => {
    window.addEventListener(NEW_ALERT_EVENT, reload) // a new alert was raised: show it now
    return () => window.removeEventListener(NEW_ALERT_EVENT, reload)
  }, [reload])
  const [busyId, setBusyId] = useState<number | null>(null)
  const [ackError, setAckError] = useState<string | null>(null)

  async function acknowledge(a: Alert) {
    setBusyId(a.id)
    setAckError(null)
    try {
      const updated = await alertApi.acknowledge(a.id)
      mutate((list) => list.map((x) => (x.id === a.id ? updated : x)))
    } catch (e) {
      setAckError(errorMessage(e))
    } finally {
      setBusyId(null)
    }
  }

  const open = data?.filter((a) => a.status === 'open') ?? []
  const acked = data?.filter((a) => a.status === 'acknowledged') ?? []
  const rows = tab === 'open' ? open : acked

  return (
    <Card>
      <div className="px-6 pt-2">
        <Tabs
          label="Alert status"
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'open', label: 'Open', count: data ? open.length : undefined },
            { value: 'acknowledged', label: 'Acknowledged', count: data ? acked.length : undefined },
          ]}
        />
      </div>
      {ackError && (
        <div className="px-6 pt-4">
          <Notice>{ackError}</Notice>
        </div>
      )}
      {loading ? (
        <Loading />
      ) : !data ? (
        <ErrorState message={error ?? ''} onRetry={reload} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={tab === 'open' ? 'No open alerts' : 'No acknowledged alerts'}
        />
      ) : (
        <Table label={tab === 'open' ? 'Open alerts' : 'Acknowledged alerts'}>
          <thead>
            <tr>
              <Th>Raised</Th>
              <Th>Camera</Th>
              <Th>Alert</Th>
              <Th>Severity</Th>
              <Th>{tab === 'open' ? <span className="sr-only">Actions</span> : 'Acknowledged'}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <Td className="numeric whitespace-nowrap text-muted" title={formatDateTime(a.created_at)}>
                  {formatRelative(a.created_at)}
                </Td>
                <Td className="whitespace-nowrap">{a.camera_name ?? '—'}</Td>
                <Td className="min-w-64">{a.message}</Td>
                <Td>
                  <Badge tone={a.severity === 'danger' ? 'danger' : 'warning'}>{a.severity === 'danger' ? 'High' : 'Medium'}</Badge>
                </Td>
                <Td className={tab === 'open' ? 'text-right' : 'text-sm text-muted'}>
                  {tab === 'open' ? (
                    <Button size="sm" variant="secondary" loading={busyId === a.id} onClick={() => acknowledge(a)}>
                      Acknowledge
                    </Button>
                  ) : (
                    <>
                      {a.acknowledged_by_name ?? 'Someone'}
                      {a.acknowledged_at && <span className="numeric block text-xs">{formatDateTime(a.acknowledged_at)}</span>}
                    </>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  )
}

function RuleSettings() {
  const { workspace, isAdmin } = useWorkspace()
  const { data, error, loading, reload, mutate } = useAsync(() => alertApi.rules(workspace.id), [workspace.id])
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<AlertRule | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  async function update(rule: AlertRule, body: Partial<AlertRule>) {
    setActionError(null)
    try {
      const updated = await alertApi.updateRule(rule.id, body)
      mutate((list) => list.map((r) => (r.id === rule.id ? updated : r)))
    } catch (e) {
      setActionError(errorMessage(e))
    }
  }

  async function remove(rule: AlertRule) {
    setActionError(null)
    try {
      await alertApi.deleteRule(rule.id)
      mutate((list) => list.filter((r) => r.id !== rule.id))
    } catch (e) {
      setActionError(errorMessage(e))
    }
  }

  return (
    <Card>
      <CardHeader
        title="Alert rules"
        actions={
          isAdmin && (
            <Button size="sm" icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>
              Add rule
            </Button>
          )
        }
      />
      {actionError && (
        <div className="px-6 pt-4">
          <Notice>{actionError}</Notice>
        </div>
      )}
      {loading ? (
        <Loading />
      ) : !data ? (
        <ErrorState message={error ?? ''} onRetry={reload} />
      ) : data.length === 0 ? (
        <EmptyState title="No rules" />
      ) : (
        <Table label="Alert rules">
          <thead>
            <tr>
              <Th>Rule</Th>
              <Th>Condition</Th>
              <Th>Enabled</Th>
              {isAdmin && (
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              )}
            </tr>
          </thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.id}>
                <Td className="font-medium whitespace-nowrap">{RULE_LABEL[r.rule_type]}</Td>
                <Td className="min-w-56 text-secondary">{describeRule(r.rule_type, r.threshold, r.window_seconds)}</Td>
                <Td>
                  {isAdmin ? (
                    <Toggle label={`Enable ${RULE_LABEL[r.rule_type]}`} checked={r.is_enabled} onChange={(v) => update(r, { is_enabled: v })} />
                  ) : (
                    <Badge tone={r.is_enabled ? 'success' : 'neutral'}>{r.is_enabled ? 'On' : 'Off'}</Badge>
                  )}
                </Td>
                {isAdmin && (
                  <Td>
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="ghost" aria-label={`Delete ${RULE_LABEL[r.rule_type]} rule`} onClick={() => remove(r)}>
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </div>
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {(adding || editing) && (
        <RuleForm
          rule={editing}
          onClose={() => {
            setAdding(false)
            setEditing(null)
          }}
          onSaved={() => {
            setAdding(false)
            setEditing(null)
            reload()
          }}
        />
      )}
    </Card>
  )
}

function RuleForm({ rule, onClose, onSaved }: { rule: AlertRule | null; onClose: () => void; onSaved: () => void }) {
  const { workspace } = useWorkspace()
  const [type, setType] = useState<RuleType>(rule?.rule_type ?? 'lying_ratio')
  const [threshold, setThreshold] = useState(String(rule?.threshold ?? 70))
  const initialWindow = splitWindow(rule?.window_seconds ?? 3600)
  const [windowValue, setWindowValue] = useState(String(initialWindow.value))
  const [windowUnit, setWindowUnit] = useState<WindowUnit>(initialWindow.unit)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const v = Number(windowValue)
    const w = v * WINDOW_UNIT_SECONDS[windowUnit]
    const t = Number(threshold)
    if (!Number.isInteger(v) || v < 1) return setError('The time window must be a whole number, at least 1.')
    if (w > MAX_WINDOW_SECONDS) return setError('The time window can be at most 7 days.')
    if (type === 'lying_ratio' && (!(t >= 1) || t > 100)) return setError('The lying limit must be between 1 and 100%.')
    setBusy(true)
    setError(null)
    try {
      const thr = type === 'lying_ratio' ? t : null
      if (rule) await alertApi.updateRule(rule.id, { window_seconds: w, ...(thr !== null ? { threshold: thr } : {}) })
      else await alertApi.createRule(workspace.id, { rule_type: type, threshold: thr, window_seconds: w, is_enabled: true })
      onSaved()
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={rule ? 'Edit rule' : 'Add rule'}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="rule-form" loading={busy}>
            {rule ? 'Save rule' : 'Add rule'}
          </Button>
        </>
      }
    >
      <form id="rule-form" onSubmit={submit} className="flex flex-col gap-4">
        {error && <Notice>{error}</Notice>}
        <Select label="Rule" value={type} disabled={rule !== null} onChange={(e) => setType(e.target.value as RuleType)}>
          {(Object.keys(RULE_LABEL) as RuleType[]).map((k) => (
            <option key={k} value={k}>
              {RULE_LABEL[k]}
            </option>
          ))}
        </Select>
        {type === 'lying_ratio' && (
          <Input
            label="Lying limit (%)"
            type="number"
            min={1}
            max={100}
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            hint="Share of detections lying"
          />
        )}
        <div className="grid grid-cols-[1fr_8rem] items-start gap-3">
          <Input
            label="Time window"
            type="number"
            min={1}
            step={1}
            value={windowValue}
            onChange={(e) => setWindowValue(e.target.value)}
            hint="Any length from 1 second to 7 days. Short windows react faster but can raise more false alarms."
          />
          <Select label="Unit" value={windowUnit} onChange={(e) => setWindowUnit(e.target.value as WindowUnit)}>
            <option value="seconds">Seconds</option>
            <option value="minutes">Minutes</option>
            <option value="hours">Hours</option>
          </Select>
        </div>
      </form>
    </Modal>
  )
}
