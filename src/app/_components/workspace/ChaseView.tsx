"use client";

import { useState } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import { ChaseBar } from "./ChaseBar";
import type { AgentNotice } from "./agentNotice";
import { chaseMessage, topicQuantity, type Channel, type Tone } from "./chaseMessage";
import { formatDayKeyShort, toDayKey } from "./dates";
import { plural } from "./labels";
import type { useTopics } from "./TopicsView";

type Choice = ReturnType<typeof useTopics>;
type Message = ReturnType<typeof chaseMessage>;

interface Draft {
  scope: string;
  channel: Channel;
  tone: Tone;
  editing?: boolean;
  edited?: Message;
  pending?: { view: string; apply: () => void };
}

/** Shared with Assuntos: changing the selection there must protect the same subject and body. */
export function useChaseDraft(scope: string, view: string) {
  const initial: Draft = { scope, channel: "whatsapp", tone: "normal" };
  const [draft, setDraft] = useState(initial);
  if (draft.scope !== scope) setDraft(initial);
  else if (draft.pending && draft.pending.view !== view) setDraft({ ...draft, pending: undefined });

  const beforeReplacing = (apply: () => void) => {
    if (draft.edited) setDraft({ ...draft, pending: { view, apply } });
    else apply();
  };
  const model = (channel: Channel, tone: Tone) => {
    if (channel === draft.channel && tone === draft.tone) return;
    beforeReplacing(() => setDraft({ scope, channel, tone }));
  };
  return {
    ...draft,
    model,
    beforeReplacing,
    edit: (edited?: Message) => setDraft({ ...draft, editing: true, edited }),
    finish: () => setDraft({ ...draft, editing: false }),
    confirmation: draft.pending ? (
      <AlertDialog
        isOpen
        title="Refazer a mensagem?"
        description="A alteração vai substituir o texto que você editou."
        actionLabel="Refazer mensagem"
        actionVariant="primary"
        cancelLabel="Manter edição"
        onOpenChange={(open) => { if (!open) setDraft((prev) => ({ ...prev, pending: undefined })); }}
        onAction={() => {
          setDraft({ scope, channel: draft.channel, tone: draft.tone });
          draft.pending?.apply();
        }}
      />
    ) : null,
  };
}

export function chaseSummary({ selected, counted, total }: Choice) {
  if (!selected) return "Nenhum assunto escolhido.";
  const tasks = total === 1 ? "1 tarefa parada" : `${counted} das ${total} tarefas paradas`;
  return `${topicQuantity(selected)} ${selected === 1 ? "soma" : "somam"} ${tasks}.`;
}

export function chaseNotice(choice: Choice): AgentNotice | null {
  if (!choice.selected) return null;
  const text = choice.suggested && choice.rows.length > 3
    ? "Escolhi os três assuntos com mais tarefas paradas."
    : chaseSummary(choice);
  return choice.message.tone === "formal" ? { text } : { text, action: { view: "formal", label: "Deixar mais formal" } };
}

const itemList = new Intl.ListFormat("pt-BR", { type: "conjunction" });

export function ChaseView({ choice }: { choice: Choice }) {
  const { message, ids } = choice;
  const { channel, tone, model } = message;
  if (!choice.rows.length) return <Card>Nada espera o cliente.</Card>;
  const visible = choice.byCount.filter(({ id }, index) => index < 3 || ids.has(id)).map((row) => ({
    ...row,
    items: itemList.format(row.items ?? [row.title]),
    deadline: formatDayKeyShort(toDayKey(row.oldestDue)),
  }));
  const generated = chaseMessage(visible.filter(({ id }) => ids.has(id)), channel, tone);
  const value = message.edited ?? generated;
  const change = (patch: Partial<Message>) => {
    const next = { ...value, ...patch };
    message.edit(next.body === generated.body && next.subject === generated.subject ? undefined : next);
  };
  return (
    <VStack gap={5} className="inout-chase">
      <Card padding={0} role="region" aria-label="Assuntos da mensagem">
        {visible.map(({ id, title, items, deadline, taskCount, chasedByToday }) => (
          <HStack key={id} className="inout-chase-row" gap={3} hAlign="between" vAlign="center">
            <VStack gap={1}>
              <CheckboxInput label={title} value={ids.has(id)} onChange={(checked) => choice.toggle(id, checked)} />
              <Text color="secondary">{items === title ? `(prazo era ${deadline})` : `${items} · prazo era ${deadline}`}</Text>
              {chasedByToday ? <Text color="secondary">Já cobrado hoje por {chasedByToday}</Text> : null}
            </VStack>
            <Text color="secondary">{plural(taskCount, "tarefa", "tarefas")}</Text>
          </HStack>
        ))}
      </Card>
      <HStack gap={3} hAlign="between" vAlign="center" wrap="wrap">
        <Heading level={2} className="inout-today-heading">Mensagem</Heading>
        <SegmentedControl label="Canal da mensagem" size="lg" value={channel} onChange={(v) => model(v === "email" ? "email" : "whatsapp", tone)}>
          <SegmentedControlItem value="whatsapp" label="WhatsApp" />
          <SegmentedControlItem value="email" label="E-mail" />
        </SegmentedControl>
        <SegmentedControl label="Tom da mensagem" size="lg" value={tone} onChange={(v) => model(channel, v === "formal" ? "formal" : "normal")}>
          <SegmentedControlItem value="normal" label="Normal" />
          <SegmentedControlItem value="formal" label="Formal" />
        </SegmentedControl>
      </HStack>
      <Card role="region" aria-label="Texto da mensagem" elevation="high" padding={5}>
        {!choice.selected && !message.edited ? <Text>{choice.rows.every((row) => row.chasedByToday)
          ? "Todos os assuntos já foram cobrados hoje. Escolha um para cobrar de novo."
          : "Escolha ao menos um assunto para montar a mensagem."}</Text> : (
          <VStack gap={4}>
            {message.editing ? (
              <>
                {channel === "email" ? <TextInput label="Assunto" value={value.subject} onChange={(subject) => change({ subject })} /> : null}
                <TextArea label="Mensagem" rows={10} value={value.body} onChange={(body) => change({ body })} />
              </>
            ) : (
              <>
                {channel === "email" ? <Text weight="bold">Assunto: {value.subject}</Text> : null}
                <Text className="inout-chase-body">{value.body}</Text>
              </>
            )}
            <HStack hAlign="end">
              <Button variant="secondary" size="lg" label={message.editing ? "Concluir edição" : "Editar mensagem"}
                onClick={message.editing ? message.finish : () => message.edit(message.edited)} />
            </HStack>
          </VStack>
        )}
      </Card>
      <ChaseBar key={message.scope} choice={choice} value={value} />
    </VStack>
  );
}
