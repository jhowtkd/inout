"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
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

const SLA_REFUSED = "Use minutos inteiros (ex.: 120).";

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
  // The SLA field holds text that is not a whole number: the state above still has the value from before it.
  const [isSlaRefused, setIsSlaRefused] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);
  const channelRef = useRef<HTMLButtonElement>(null);
  const healthRef = useRef<HTMLButtonElement>(null);
  const slaRef = useRef<HTMLInputElement>(null);
  const typedSinceSubmit = useRef(false);

  const save = async () => {
    if (isSaving) return;
    if (isSlaRefused) {
      slaRef.current?.focus();
      return;
    }
    setIsSaving(true);
    typedSinceSubmit.current = false;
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
    // A late refusal must not move the cursor while the person is typing somewhere else.
    if (typedSinceSubmit.current) return;
    const firstInvalid = [
      ["name", nameRef],
      ["slug", slugRef],
      ["channel", channelRef],
      ["healthStatus", healthRef],
      ["slaTargetMinutes", slaRef],
    ] as const;
    firstInvalid.find(([key]) => result.fieldErrors[key])?.[1].current?.focus();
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
      title={isNew ? "Novo cliente" : "Editar cliente"}
      subtitle={isNew ? "Cada cliente é um espaço com as próprias tarefas." : client.name}
      footer={
        // The SLA field only refuses its text when it loses the focus, and its message would push the buttons from
        // under the pointer, losing the click. So the press leaves the focus alone, and the click on save takes it.
        <HStack gap={2} hAlign="end" wrap="wrap" onMouseDown={(event) => event.preventDefault()}>
          <Button label="Cancelar" variant="secondary" onClick={onClose} />
          <Button
            label={isNew ? "Cadastrar cliente" : "Salvar alterações"}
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
      <VStack
        gap={4}
        onInputCapture={() => {
          typedSinceSubmit.current = true;
        }}
      >
        <TextInput
          ref={nameRef}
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
          ref={slugRef}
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
              ? "Letras minúsculas, números e hífens (ex.: cliente-exemplo). Em branco, é gerado a partir do nome."
              : "Letras minúsculas, números e hífens (ex.: cliente-exemplo)."
          }
          status={errorStatus(fieldErrors.slug)}
        />
        <Selector
          ref={channelRef}
          label="Canal"
          options={CHANNEL_OPTIONS}
          value={channel}
          onChange={(value) => {
            if (isClientChannel(value)) setChannel(value);
          }}
          status={errorStatus(fieldErrors.channel)}
        />
        <Selector
          ref={healthRef}
          label="Saúde da conta"
          options={HEALTH_OPTIONS}
          value={healthStatus}
          onChange={(value) => {
            if (isClientHealthStatus(value)) setHealthStatus(value);
          }}
          status={errorStatus(fieldErrors.healthStatus)}
        />
        <NumberInput
          ref={slaRef}
          isWheelEnabled={false}
          label="Meta de SLA"
          description="Tempo de resposta combinado com o cliente, em minutos. Mínimo de 1 minuto."
          value={slaTargetMinutes}
          // onChange only fires on blur: clearing the error there alone would move the save button mid-click.
          onInput={() => setFieldErrors((errors) => withoutError(errors, "slaTargetMinutes"))}
          onChange={(value) => {
            setSlaTargetMinutes(Number.isFinite(value) ? value : null);
            setFieldErrors((errors) => withoutError(errors, "slaTargetMinutes"));
          }}
          units="min"
          isIntegerOnly
          isOptional
          hasClear
          onEntryErrorChange={(refused) => setIsSlaRefused(refused !== null)}
          status={errorStatus(isSlaRefused ? SLA_REFUSED : fieldErrors.slaTargetMinutes)}
        />
      </VStack>
    </ResponsiveDialog>
  );
}
