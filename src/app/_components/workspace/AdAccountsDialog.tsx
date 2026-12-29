"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { monthKeyOf, nextMonthKey, toAgentDayKey } from "@/agent/calendar";
import { formatCentsBRL, formatMonthKey } from "@/agent/format";
import {
  createAdAccountAction,
  setAdAccountActiveAction,
  updateAdAccountAction,
} from "@/app/actions";
import type { AdAccount, AdAccountWithBudgets, ClientSummary, UpdateAdAccountInput } from "@/data/types";
import { PLATFORM_LABELS } from "./labels";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { errorStatus, withoutError } from "./fieldErrors";
import { useActionFeedback } from "./useActionFeedback";
import { useIsPhone } from "./useViewport";

const MONEY_REFUSED = "Use só números, com vírgula para os centavos (ex.: 3500,00).";
const BUDGET_NOT_POSITIVE = "Use um valor maior que zero ou deixe em branco.";
const TOLERANCE_REFUSED = "Use um número inteiro de 0 a 100 (ex.: 10).";
const MIN_DIFF_NEGATIVE = "Use zero ou um valor maior.";

type FormState = { account: AdAccountWithBudgets | null } | null;

/** The "YYYY-MM" being planned now, in the agency zone. */
function currentMonthKey(): string {
  return monthKeyOf(toAgentDayKey(new Date()));
}

/** The planned budget of a month, or null when that month has none (never another source). */
function budgetOf(account: AdAccountWithBudgets | null, month: string): number | null {
  if (!account) return null;
  return account.budgets.find((budget) => budget.month === month)?.budgetCents ?? null;
}

/** Ad accounts of a client: list, create, edit (budget, limits, prepaid) and deactivate. */
export function AdAccountsDialog({
  client,
  accounts,
  focusAccountId = null,
  focusReason = "alert",
  onClose,
  isLoading = false,
  loadError = false,
  onRetry,
  onChanged,
}: {
  client: ClientSummary;
  accounts: AdAccountWithBudgets[];
  /** Account to mark and focus (the one an alert is about). Never another one when it is not listed. */
  focusAccountId?: string | null;
  /** Why that account: an alert is about it, or it has no budget (Diretoria). */
  focusReason?: "alert" | "budget";
  onClose: () => void;
  /** True while the parent fetches the accounts of this client. */
  isLoading?: boolean;
  /** True when the parent could not fetch the accounts. */
  loadError?: boolean;
  onRetry?: () => void;
  /** Called with the account the server saved, after a save or toggle, so the parent reloads. */
  onChanged?: (account: AdAccount) => void;
}) {
  const [form, setForm] = useState<FormState>(null);
  const isFocusMissing =
    focusAccountId !== null && !isLoading && !loadError && !accounts.some((account) => account.id === focusAccountId);

  if (form) {
    return (
      <AdAccountForm
        clientId={client.id}
        clientName={client.name}
        account={form.account}
        onBack={() => setForm(null)}
        onClose={onClose}
        onChanged={onChanged}
      />
    );
  }

  return (
    <ResponsiveDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title="Contas de anúncio"
      subtitle={client.name}
      footer={
        <HStack gap={2} hAlign="end" wrap="wrap">
          <Button label="Fechar" variant="secondary" onClick={onClose} />
          <Button label="Nova conta" variant="primary" onClick={() => setForm({ account: null })} />
        </HStack>
      }
    >
      <VStack gap={2}>
        {loadError ? (
          <VStack gap={2}>
            <Text type="supporting" color="secondary">
              Não foi possível carregar as contas agora. Tente de novo.
            </Text>
            {onRetry ? <Button size="sm" variant="secondary" label="Tentar de novo" onClick={onRetry} /> : null}
          </VStack>
        ) : null}
        {isFocusMissing ? (
          <Text type="supporting" color="secondary" role="status">
            {focusReason === "alert"
              ? "A conta deste aviso não está na lista deste cliente."
              : "A conta escolhida não está mais na lista deste cliente."}
          </Text>
        ) : null}
        {isLoading && accounts.length === 0 ? (
          <HStack gap={2} vAlign="center" role="status" aria-live="polite">
            <Spinner size="sm" aria-label="Carregando contas de anúncio" />
            <Text type="supporting" color="secondary">
              Carregando contas de anúncio…
            </Text>
          </HStack>
        ) : accounts.length === 0 ? (
          loadError ? null : (
            <Text type="supporting" color="secondary">
              Nenhuma conta cadastrada. Cadastre a primeira para o agente acompanhar o gasto dela.
            </Text>
          )
        ) : (
          <List hasDividers>
            {accounts.map((account) => (
              <AdAccountRow
                key={account.id}
                account={account}
                focusLabel={
                  account.id !== focusAccountId ? null : focusReason === "alert" ? "Conta deste aviso" : "Conta escolhida"
                }
                onEdit={() => setForm({ account })}
                onChanged={onChanged}
              />
            ))}
          </List>
        )}
      </VStack>
    </ResponsiveDialog>
  );
}

function AdAccountRow({
  account,
  focusLabel,
  onEdit,
  onChanged,
}: {
  account: AdAccountWithBudgets;
  /** What marks the account the dialog was opened for; null in the others. */
  focusLabel: string | null;
  onEdit: () => void;
  onChanged?: (account: AdAccount) => void;
}) {
  const isFocused = focusLabel !== null;
  const runAction = useActionFeedback();
  const isPhone = useIsPhone();
  const controlSize = isPhone ? "md" : "sm";
  const [isBusy, setIsBusy] = useState(false);
  const rowRef = useRef<HTMLLIElement>(null);
  // The rows arrive after the dialog has already placed its own focus, so this one wins.
  useEffect(() => {
    if (!isFocused) return;
    rowRef.current?.focus();
    rowRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [isFocused]);
  const current = currentMonthKey();
  const currentBudget = budgetOf(account, current);
  const nextBudget = budgetOf(account, nextMonthKey(current));
  const parts = [
    PLATFORM_LABELS[account.platform],
    currentBudget === null ? "verba a definir" : `verba ${formatCentsBRL(currentBudget)}/mês`,
    nextBudget === null ? null : `${formatCentsBRL(nextBudget)} no próximo mês`,
    account.isPrepaid ? "pré-paga" : null,
    account.active && !account.nektSourceSlug ? "sem fonte na Nekt" : null,
    account.active ? null : "desativada",
  ].filter(Boolean);

  const toggleActive = async () => {
    if (isBusy) return;
    setIsBusy(true);
    const result = await runAction(setAdAccountActiveAction(account.id, !account.active), {
      errorToastId: `account:active:${account.id}:${!account.active}`,
      success: account.active ? `${account.name} desativada.` : `${account.name} ativada.`,
    });
    setIsBusy(false);
    if (result.ok) onChanged?.(result.data);
  };

  return (
    <ListItem
      ref={rowRef}
      tabIndex={isFocused ? -1 : undefined}
      // Also the dialog's own autofocus target: back from the edit form it focuses after the row does.
      data-autofocus={isFocused ? "" : undefined}
      data-account-id={account.id}
      isSelected={isFocused}
      // Nodes, not strings (a string is cut to one line), and the commands under them, so names that
      // only differ at the end stay readable on a narrow screen.
      label={
        <Text display="block" style={{ overflowWrap: "anywhere" }}>
          {account.name}
        </Text>
      }
      description={
        <VStack gap={1.5} hAlign="start">
          {focusLabel ? <Badge variant="purple" label={focusLabel} /> : null}
          <Text type="supporting">{parts.join(" · ")}</Text>
          <HStack gap={isPhone ? 2 : 1.5} wrap="wrap">
            <Button
              size={controlSize}
              variant="ghost"
              label="Editar"
              aria-label={`Editar conta ${account.name}`}
              onClick={onEdit}
            />
            <Button
              size={controlSize}
              variant="ghost"
              label={account.active ? "Desativar" : "Ativar"}
              aria-label={`${account.active ? "Desativar" : "Ativar"} conta ${account.name}`}
              isLoading={isBusy}
              onClick={toggleActive}
            />
          </HStack>
        </VStack>
      }
    />
  );
}

function AdAccountForm({
  clientId,
  clientName,
  account,
  onBack,
  onClose,
  onChanged,
}: {
  clientId: string;
  clientName: string;
  account: AdAccountWithBudgets | null;
  onBack: () => void;
  onClose: () => void;
  onChanged?: (account: AdAccount) => void;
}) {
  const isNew = !account;
  const runAction = useActionFeedback();
  const [name, setName] = useState(account?.name ?? "");
  const [externalAccountId, setExternalAccountId] = useState("");
  const [nektSourceSlug, setNektSourceSlug] = useState(account?.nektSourceSlug ?? "");
  // Frozen when the form opens: a month turn while it stays open never relabels the fields or
  // re-bases the change detection onto the new months.
  const [current] = useState(currentMonthKey);
  const next = nextMonthKey(current);
  const initialBudgetCents = budgetOf(account, current);
  const initialNextBudgetCents = budgetOf(account, next);
  const [budgetReais, setBudgetReais] = useState<number | null>(
    initialBudgetCents === null ? null : initialBudgetCents / 100,
  );
  const [nextBudgetReais, setNextBudgetReais] = useState<number | null>(
    initialNextBudgetCents === null ? null : initialNextBudgetCents / 100,
  );
  const [paceTolerancePct, setPaceTolerancePct] = useState<number | null>(account?.paceTolerancePct ?? 10);
  const [minDiffReais, setMinDiffReais] = useState<number | null>((account?.paceMinDiffCents ?? 20000) / 100);
  const [isPrepaid, setIsPrepaid] = useState(account?.isPrepaid ?? false);
  const [active, setActive] = useState(account?.active ?? true);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Number fields holding text that is not a number, with the reason: the state above still has the value from before it.
  const [refusedTexts, setRefusedTexts] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const budgetRef = useRef<HTMLInputElement>(null);
  const nextBudgetRef = useRef<HTMLInputElement>(null);
  const toleranceRef = useRef<HTMLInputElement>(null);
  const minDiffRef = useRef<HTMLInputElement>(null);

  /** For a number field's onEntryErrorChange: keeps the reason while the text in it is refused. */
  const refuseText = (field: string, message: string) => (refused: object | null) =>
    setRefusedTexts((texts) => (refused ? { ...texts, [field]: message } : withoutError(texts, field)));
  const numberStatus = (field: string) => errorStatus(refusedTexts[field] ?? fieldErrors[field]);

  const save = async () => {
    if (isSaving) return;
    const monthlyBudgetCents = budgetReais === null ? null : Math.round(budgetReais * 100);
    const nextMonthBudgetCents = nextBudgetReais === null ? null : Math.round(nextBudgetReais * 100);
    const paceMinDiffCents = minDiffReais === null ? null : Math.round(minDiffReais * 100);
    const outOfRange: Record<string, string> = {};
    if (monthlyBudgetCents !== null && monthlyBudgetCents < 1) outOfRange.budgetReais = BUDGET_NOT_POSITIVE;
    if (nextMonthBudgetCents !== null && nextMonthBudgetCents < 1) outOfRange.nextBudgetReais = BUDGET_NOT_POSITIVE;
    if (paceTolerancePct !== null && (paceTolerancePct < 0 || paceTolerancePct > 100)) {
      outOfRange.paceTolerancePct = TOLERANCE_REFUSED;
    }
    if (paceMinDiffCents !== null && paceMinDiffCents < 0) outOfRange.minDiffReais = MIN_DIFF_NEGATIVE;
    const firstRefused = (
      [
        ["budgetReais", budgetRef],
        ["nextBudgetReais", nextBudgetRef],
        ["paceTolerancePct", toleranceRef],
        ["minDiffReais", minDiffRef],
      ] as const
    ).find(([field]) => refusedTexts[field] ?? outOfRange[field]);
    if (firstRefused) {
      setFieldErrors((errors) => ({ ...errors, ...outOfRange }));
      firstRefused[1].current?.focus();
      return;
    }
    setIsSaving(true);
    // Blank clears the source; the server validates the characters and the length.
    const sourceSlug = nektSourceSlug.trim() === "" ? null : nektSourceSlug.trim();
    let action;
    if (isNew) {
      action = createAdAccountAction({
        clientId,
        platform: "meta",
        externalAccountId: externalAccountId.trim(),
        name,
        nektSourceSlug: sourceSlug,
        monthlyBudgetCents,
        nextMonthBudgetCents,
        budgetMonth: current,
        paceTolerancePct: paceTolerancePct ?? 10,
        paceMinDiffCents: paceMinDiffCents ?? 20000,
        isPrepaid,
      });
    } else {
      const changes: UpdateAdAccountInput = {};
      if (name !== account.name) changes.name = name;
      if (sourceSlug !== account.nektSourceSlug) changes.nektSourceSlug = sourceSlug;
      if (monthlyBudgetCents !== initialBudgetCents) changes.monthlyBudgetCents = monthlyBudgetCents;
      if (nextMonthBudgetCents !== initialNextBudgetCents) changes.nextMonthBudgetCents = nextMonthBudgetCents;
      if ((paceTolerancePct ?? 10) !== account.paceTolerancePct) changes.paceTolerancePct = paceTolerancePct ?? 10;
      if ((paceMinDiffCents ?? 20000) !== account.paceMinDiffCents) changes.paceMinDiffCents = paceMinDiffCents ?? 20000;
      if (isPrepaid !== account.isPrepaid) changes.isPrepaid = isPrepaid;
      if (active !== account.active) changes.active = active;
      // The budgets refer to the months this form opened on; the server refuses the save when its
      // month has already turned instead of landing them on the new months.
      if (changes.monthlyBudgetCents !== undefined || changes.nextMonthBudgetCents !== undefined) {
        changes.budgetMonth = current;
      }
      action = updateAdAccountAction(account.id, changes);
    }
    const result = await runAction(action, {
      errorToastId: isNew ? `account:create:${clientId}` : `account:update:${account.id}`,
      hasInlineFieldErrors: true,
    });
    setIsSaving(false);
    if (result.ok) {
      onChanged?.(result.data);
      onBack();
      return;
    }
    // Money errors arrive in cents fields; show them on the reais inputs they came from.
    const mapped = { ...result.fieldErrors };
    if (mapped.monthlyBudgetCents && !mapped.budgetReais) mapped.budgetReais = mapped.monthlyBudgetCents;
    if (mapped.nextMonthBudgetCents && !mapped.nextBudgetReais) mapped.nextBudgetReais = mapped.nextMonthBudgetCents;
    if (mapped.paceMinDiffCents && !mapped.minDiffReais) mapped.minDiffReais = mapped.paceMinDiffCents;
    setFieldErrors(mapped);
  };
  // The click on save settles the field that had the focus: what is sent is what came out of it, not of the render before.
  const latestSave = useRef(save);
  useLayoutEffect(() => {
    latestSave.current = save;
  });

  return (
    <ResponsiveDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title={isNew ? "Nova conta de anúncio" : "Editar conta de anúncio"}
      subtitle={isNew ? clientName : `${account.name} · ${PLATFORM_LABELS[account.platform]} ${account.externalAccountId}`}
      footer={
        // A number field only refuses its text when it loses the focus, and its message would push the buttons from
        // under the pointer, losing the click. So the press leaves the focus alone, and the click on save takes it.
        <HStack gap={2} hAlign="end" wrap="wrap" onMouseDown={(event) => event.preventDefault()}>
          <Button label="Voltar" variant="secondary" onClick={onBack} />
          <Button
            label={isNew ? "Cadastrar conta" : "Salvar alterações"}
            variant="primary"
            isLoading={isSaving}
            onClick={(event) => {
              flushSync(() => event.currentTarget.focus());
              void latestSave.current();
            }}
          />
        </HStack>
      }
    >
      <VStack gap={4}>
        <TextInput
          label="Nome"
          value={name}
          onChange={(value) => {
            setName(value);
            setFieldErrors((errors) => withoutError(errors, "name"));
          }}
          onEnter={save}
          isRequired
          hasAutoFocus
          placeholder="Ex.: Conta principal Meta"
          status={errorStatus(fieldErrors.name)}
        />
        {isNew ? (
          <>
            <Text type="supporting" color="secondary">
              Por enquanto, só contas Meta Ads. A integração com Google Ads vem em breve.
            </Text>
            <TextInput
              label="ID na plataforma"
              value={externalAccountId}
              onChange={(value) => {
                setExternalAccountId(value.trim());
                setFieldErrors((errors) => withoutError(errors, "externalAccountId"));
              }}
              onEnter={save}
              isRequired
              placeholder="Ex.: 123456789012345"
              description="Só números, como aparece no Gerenciador de Anúncios. Não muda depois."
              status={errorStatus(fieldErrors.externalAccountId)}
            />
          </>
        ) : null}
        <TextInput
          label="Fonte na Nekt"
          value={nektSourceSlug}
          onChange={(value) => {
            setNektSourceSlug(value);
            setFieldErrors((errors) => withoutError(errors, "nektSourceSlug"));
          }}
          onEnter={save}
          placeholder="Ex.: facebook-ads-AbC1"
          description="Código da fonte do Meta Ads na Nekt, de onde o agente lê o gasto. Sem ele, a conta ativa não é lida."
          status={errorStatus(fieldErrors.nektSourceSlug)}
        />
        <NumberInput
          ref={budgetRef}
          isWheelEnabled={false}
          label="Verba deste mês"
          description={`Planejado para ${formatMonthKey(current)}, em reais. Em branco, fica a definir (sem avisos de ritmo).`}
          value={budgetReais}
          onChange={(value) => {
            setBudgetReais(Number.isFinite(value) ? value : null);
            setFieldErrors((errors) => withoutError(errors, "budgetReais"));
          }}
          units="R$"
          isOptional
          hasClear
          onEntryErrorChange={refuseText("budgetReais", MONEY_REFUSED)}
          status={numberStatus("budgetReais")}
        />
        <NumberInput
          ref={nextBudgetRef}
          isWheelEnabled={false}
          label="Verba do próximo mês"
          description={`Planejado para ${formatMonthKey(next)}, em reais. Pode cadastrar antes da virada, sem mudar a deste mês.`}
          value={nextBudgetReais}
          onChange={(value) => {
            setNextBudgetReais(Number.isFinite(value) ? value : null);
            setFieldErrors((errors) => withoutError(errors, "nextBudgetReais"));
          }}
          units="R$"
          isOptional
          hasClear
          onEntryErrorChange={refuseText("nextBudgetReais", MONEY_REFUSED)}
          status={numberStatus("nextBudgetReais")}
        />
        <NumberInput
          ref={toleranceRef}
          isWheelEnabled={false}
          label="Tolerância do ritmo"
          description="O aviso de ritmo passa dessa porcentagem do esperado e da diferença mínima."
          value={paceTolerancePct}
          onChange={(value) => {
            setPaceTolerancePct(Number.isFinite(value) ? value : null);
            setFieldErrors((errors) => withoutError(errors, "paceTolerancePct"));
          }}
          units="%"
          isIntegerOnly
          onEntryErrorChange={refuseText("paceTolerancePct", TOLERANCE_REFUSED)}
          status={numberStatus("paceTolerancePct")}
        />
        <NumberInput
          ref={minDiffRef}
          isWheelEnabled={false}
          label="Diferença mínima"
          description="O aviso de ritmo passa dessa diferença em reais e da tolerância."
          value={minDiffReais}
          onChange={(value) => {
            setMinDiffReais(Number.isFinite(value) ? value : null);
            setFieldErrors((errors) => withoutError(errors, "minDiffReais"));
          }}
          units="R$"
          onEntryErrorChange={refuseText("minDiffReais", MONEY_REFUSED)}
          status={numberStatus("minDiffReais")}
        />
        <Switch
          label="Conta pré-paga"
          description="O saldo pré-pago está indisponível. Por enquanto, o agente não avisa quando o saldo está baixo."
          value={isPrepaid}
          onChange={setIsPrepaid}
        />
        {isNew ? null : (
          <Switch
            label="Conta ativa"
            description="Desativar pausa a coleta sem apagar o histórico."
            value={active}
            onChange={setActive}
          />
        )}
      </VStack>
    </ResponsiveDialog>
  );
}
