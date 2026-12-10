"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { formatCentsBRL } from "@/agent/format";
import {
  createAdAccountAction,
  setAdAccountActiveAction,
  updateAdAccountAction,
} from "@/app/actions";
import type { AdAccount, AdPlatform, ClientSummary, UpdateAdAccountInput } from "@/data/types";
import { PLATFORM_LABELS, SIGNUP_PLATFORM_OPTIONS, isAdPlatform } from "./labels";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { errorStatus, withoutError } from "./fieldErrors";
import { useActionFeedback } from "./useActionFeedback";

type FormState = { account: AdAccount | null } | null;

/** Ad accounts of a client: list, create, edit (budget, limits, prepaid) and deactivate. */
export function AdAccountsDialog({
  client,
  accounts,
  onClose,
}: {
  client: ClientSummary;
  accounts: AdAccount[];
  onClose: () => void;
}) {
  const [form, setForm] = useState<FormState>(null);

  if (form) {
    return (
      <AdAccountForm
        clientId={client.id}
        clientName={client.name}
        account={form.account}
        onBack={() => setForm(null)}
        onClose={onClose}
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
      {accounts.length === 0 ? (
        <Text type="supporting" color="secondary">
          Nenhuma conta cadastrada. Cadastre a primeira para o agente acompanhar o gasto dela.
        </Text>
      ) : (
        <List hasDividers>
          {accounts.map((account) => (
            <AdAccountRow key={account.id} account={account} onEdit={() => setForm({ account })} />
          ))}
        </List>
      )}
    </ResponsiveDialog>
  );
}

function AdAccountRow({ account, onEdit }: { account: AdAccount; onEdit: () => void }) {
  const runAction = useActionFeedback();
  const [isBusy, setIsBusy] = useState(false);
  const parts = [
    PLATFORM_LABELS[account.platform],
    account.monthlyBudgetCents === null ? "verba a definir" : `verba ${formatCentsBRL(account.monthlyBudgetCents)}/mês`,
    account.isPrepaid ? "pré-paga" : null,
    account.active ? null : "desativada",
  ].filter(Boolean);

  const toggleActive = async () => {
    if (isBusy) return;
    setIsBusy(true);
    await runAction(setAdAccountActiveAction(account.id, !account.active), {
      success: account.active ? `${account.name} desativada.` : `${account.name} ativada.`,
    });
    setIsBusy(false);
  };

  return (
    <ListItem
      label={account.name}
      description={<Text type="supporting">{parts.join(" · ")}</Text>}
      endContent={
        <HStack gap={1.5}>
          <Button size="sm" variant="ghost" label="Editar" onClick={onEdit} />
          <Button
            size="sm"
            variant="ghost"
            label={account.active ? "Desativar" : "Ativar"}
            isLoading={isBusy}
            onClick={toggleActive}
          />
        </HStack>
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
}: {
  clientId: string;
  clientName: string;
  account: AdAccount | null;
  onBack: () => void;
  onClose: () => void;
}) {
  const isNew = !account;
  const runAction = useActionFeedback();
  const [name, setName] = useState(account?.name ?? "");
  const [platform, setPlatform] = useState<AdPlatform>(account?.platform ?? "meta");
  const [externalAccountId, setExternalAccountId] = useState("");
  const [budgetReais, setBudgetReais] = useState<number | null>(
    account?.monthlyBudgetCents === null || account?.monthlyBudgetCents === undefined
      ? null
      : account.monthlyBudgetCents / 100,
  );
  const [paceTolerancePct, setPaceTolerancePct] = useState<number | null>(account?.paceTolerancePct ?? 10);
  const [minDiffReais, setMinDiffReais] = useState<number | null>((account?.paceMinDiffCents ?? 20000) / 100);
  const [isPrepaid, setIsPrepaid] = useState(account?.isPrepaid ?? false);
  const [active, setActive] = useState(account?.active ?? true);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  const save = async () => {
    if (isSaving) return;
    setIsSaving(true);
    const monthlyBudgetCents = budgetReais === null ? null : Math.round(budgetReais * 100);
    const paceMinDiffCents = minDiffReais === null ? null : Math.round(minDiffReais * 100);
    let action;
    if (isNew) {
      action = createAdAccountAction({
        clientId,
        platform,
        externalAccountId: externalAccountId.trim(),
        name,
        monthlyBudgetCents,
        paceTolerancePct: paceTolerancePct ?? 10,
        paceMinDiffCents: paceMinDiffCents ?? 20000,
        isPrepaid,
      });
    } else {
      const changes: UpdateAdAccountInput = {};
      if (name !== account.name) changes.name = name;
      if (monthlyBudgetCents !== account.monthlyBudgetCents) changes.monthlyBudgetCents = monthlyBudgetCents;
      if ((paceTolerancePct ?? 10) !== account.paceTolerancePct) changes.paceTolerancePct = paceTolerancePct ?? 10;
      if ((paceMinDiffCents ?? 20000) !== account.paceMinDiffCents) changes.paceMinDiffCents = paceMinDiffCents ?? 20000;
      if (isPrepaid !== account.isPrepaid) changes.isPrepaid = isPrepaid;
      if (active !== account.active) changes.active = active;
      action = updateAdAccountAction(account.id, changes);
    }
    const result = await runAction(action, { hasInlineFieldErrors: true });
    setIsSaving(false);
    if (result.ok) {
      onBack();
      return;
    }
    // Money errors arrive in cents fields; show them on the reais inputs they came from.
    const mapped = { ...result.fieldErrors };
    if (mapped.monthlyBudgetCents && !mapped.budgetReais) mapped.budgetReais = mapped.monthlyBudgetCents;
    if (mapped.paceMinDiffCents && !mapped.minDiffReais) mapped.minDiffReais = mapped.paceMinDiffCents;
    setFieldErrors(mapped);
  };

  return (
    <ResponsiveDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title={isNew ? "Nova conta de anúncio" : "Editar conta de anúncio"}
      subtitle={isNew ? clientName : `${account.name} · ${PLATFORM_LABELS[account.platform]} ${account.externalAccountId}`}
      footer={
        <HStack gap={2} hAlign="end" wrap="wrap">
          <Button label="Voltar" variant="secondary" onClick={onBack} />
          <Button
            label={isNew ? "Cadastrar conta" : "Salvar alterações"}
            variant="primary"
            isLoading={isSaving}
            onClick={save}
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
            <Selector
              label="Plataforma"
              options={SIGNUP_PLATFORM_OPTIONS}
              value={platform}
              onChange={(value) => {
                if (isAdPlatform(value)) setPlatform(value);
              }}
              status={errorStatus(fieldErrors.platform)}
            />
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
        <NumberInput
          label="Verba do mês"
          description="Planejado da conta no mês, em reais. Em branco, fica a definir (sem avisos de ritmo)."
          value={budgetReais}
          onChange={(value) => {
            setBudgetReais(Number.isFinite(value) ? value : null);
            setFieldErrors((errors) => withoutError(errors, "budgetReais"));
          }}
          units="R$"
          min={0.01}
          isOptional
          hasClear
          status={errorStatus(fieldErrors.budgetReais)}
        />
        <NumberInput
          label="Tolerância do ritmo"
          description="O aviso de ritmo passa dessa porcentagem do esperado e da diferença mínima."
          value={paceTolerancePct}
          onChange={(value) => {
            setPaceTolerancePct(Number.isFinite(value) ? value : null);
            setFieldErrors((errors) => withoutError(errors, "paceTolerancePct"));
          }}
          units="%"
          min={0}
          max={100}
          isIntegerOnly
          status={errorStatus(fieldErrors.paceTolerancePct)}
        />
        <NumberInput
          label="Diferença mínima"
          description="O aviso de ritmo passa dessa diferença em reais e da tolerância."
          value={minDiffReais}
          onChange={(value) => {
            setMinDiffReais(Number.isFinite(value) ? value : null);
            setFieldErrors((errors) => withoutError(errors, "minDiffReais"));
          }}
          units="R$"
          min={0}
          status={errorStatus(fieldErrors.minDiffReais)}
        />
        <Switch
          label="Conta pré-paga"
          description="O agente avisa quando o saldo não cobre os dias restantes no ritmo planejado."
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
