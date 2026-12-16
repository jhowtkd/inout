"use client";

import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput } from "@astryxdesign/core/TextInput";
import { createClientAction, updateClientAction } from "@/app/actions";
import type { Client, ClientChannel, ClientHealthStatus, UpdateClientInput } from "@/data/types";
import { CHANNEL_OPTIONS, HEALTH_OPTIONS, isClientChannel, isClientHealthStatus } from "./labels";
import { ResponsiveDialog } from "./ResponsiveDialog";
import { errorStatus, withoutError } from "./fieldErrors";
import { useActionFeedback } from "./useActionFeedback";

/** Create a client, or edit the one given. Mounted only while open, so every opening starts from fresh fields. */
export function ClientFormDialog({
  client,
  onClose,
  onSaved,
}: {
  client?: Client;
  onClose: () => void;
  onSaved: (client: Client, isNew: boolean) => void;
}) {
  const isNew = !client;
  const runAction = useActionFeedback();
  const [name, setName] = useState(client?.name ?? "");
  const [slug, setSlug] = useState(client?.slug ?? "");
  const [channel, setChannel] = useState<ClientChannel>(client?.channel ?? "other");
  const [healthStatus, setHealthStatus] = useState<ClientHealthStatus>(client?.healthStatus ?? "ok");
  const [slaTargetMinutes, setSlaTargetMinutes] = useState<number | null>(client?.slaTargetMinutes ?? null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  const save = async () => {
    if (isSaving) return;
    setIsSaving(true);
    let action;
    if (isNew) {
      action = createClientAction({
        name,
        ...(slug.trim() ? { slug: slug.trim() } : {}),
        channel,
        healthStatus,
        slaTargetMinutes,
      });
    } else {
      const changes: UpdateClientInput = {};
      if (name !== client.name) changes.name = name;
      if (slug.trim() !== client.slug) changes.slug = slug.trim();
      if (channel !== client.channel) changes.channel = channel;
      if (healthStatus !== client.healthStatus) changes.healthStatus = healthStatus;
      if (slaTargetMinutes !== client.slaTargetMinutes) changes.slaTargetMinutes = slaTargetMinutes;
      action = updateClientAction(client.id, changes);
    }
    const result = await runAction(action, {
      errorToastId: isNew ? "client:create" : `client:update:${client.id}`,
      hasInlineFieldErrors: true,
    });
    setIsSaving(false);
    if (result.ok) {
      onSaved(result.data, isNew);
      return;
    }
    setFieldErrors(result.fieldErrors);
  };

  return (
    <ResponsiveDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title={isNew ? "Novo cliente" : "Editar cliente"}
      subtitle={isNew ? "Cada cliente é um espaço com as próprias tarefas." : client.name}
      footer={
        <HStack gap={2} hAlign="end" wrap="wrap">
          <Button label="Cancelar" variant="secondary" onClick={onClose} />
          <Button
            label={isNew ? "Cadastrar cliente" : "Salvar alterações"}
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
          placeholder="Ex.: Padaria Aurora"
          status={errorStatus(fieldErrors.name)}
        />
        <TextInput
          label="Identificador na URL"
          value={slug}
          onChange={(value) => {
            setSlug(value.toLowerCase());
            setFieldErrors((errors) => withoutError(errors, "slug"));
          }}
          onEnter={save}
          isOptional={isNew}
          description={
            isNew
              ? "Letras minúsculas, números e hífens. Em branco, é gerado a partir do nome."
              : "Letras minúsculas, números e hífens."
          }
          status={errorStatus(fieldErrors.slug)}
        />
        <Selector
          label="Canal"
          options={CHANNEL_OPTIONS}
          value={channel}
          onChange={(value) => {
            if (isClientChannel(value)) setChannel(value);
          }}
          status={errorStatus(fieldErrors.channel)}
        />
        <Selector
          label="Saúde da conta"
          options={HEALTH_OPTIONS}
          value={healthStatus}
          onChange={(value) => {
            if (isClientHealthStatus(value)) setHealthStatus(value);
          }}
          status={errorStatus(fieldErrors.healthStatus)}
        />
        <NumberInput
          label="Meta de SLA"
          description="Tempo de resposta combinado com o cliente, em minutos."
          value={slaTargetMinutes}
          onChange={(value) => setSlaTargetMinutes(Number.isFinite(value) ? value : null)}
          units="min"
          min={1}
          isIntegerOnly
          isOptional
          hasClear
          status={errorStatus(fieldErrors.slaTargetMinutes)}
        />
      </VStack>
    </ResponsiveDialog>
  );
}
