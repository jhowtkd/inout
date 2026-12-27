"use client";

import { useMemo, useRef, useState, type RefObject } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { Table, pixel, proportional, useTableStickyColumns, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import {
  createActivityTypeAction,
  reorderActivityTypesAction,
  updateActivityTypeAction,
} from "@/app/actions";
import type { ActivityArea, ActivityType } from "@/data/types";
import { errorStatus, withoutError } from "@/app/_components/workspace/fieldErrors";
import { AREA_LABELS, AREA_OPTIONS, isActivityArea } from "@/app/_components/workspace/labels";
import { ResponsiveDialog } from "@/app/_components/workspace/ResponsiveDialog";
import { useActionFeedback } from "@/app/_components/workspace/useActionFeedback";
import { useElementWidth, useIsPhone } from "@/app/_components/workspace/useViewport";

interface TypeRow extends Record<string, unknown> {
  id: string;
  type: ActivityType;
}

const ACTIVITY_STICKY_START = ["name"];
const ACTIVITY_STICKY_END = ["actions"];
// Column minimums sum 866 px; with this page's padding the table needs 920 px of container
// (audit #78). Below that the sticky columns squeeze the middle ones and Subir/Descer are
// clipped, so the phone list — where both buttons keep their full label — takes over.
const ACTIVITY_TABLE_MIN_WIDTH = 920;

function TypeFormFields({
  nameRef,
  name,
  area,
  skipsInternalReview,
  isUmbrella,
  fieldErrors,
  isDisabled,
  onNameChange,
  onAreaChange,
  onSkipsChange,
  onUmbrellaChange,
  onSave,
}: {
  nameRef?: RefObject<HTMLInputElement | null>;
  name: string;
  area: ActivityArea;
  skipsInternalReview: boolean;
  isUmbrella: boolean;
  fieldErrors: Record<string, string>;
  isDisabled: boolean;
  onNameChange: (value: string) => void;
  onAreaChange: (value: string) => void;
  onSkipsChange: (value: boolean) => void;
  onUmbrellaChange: (value: boolean) => void;
  onSave: () => void;
}) {
  const controlSize = useIsPhone() ? "md" : "sm";
  return (
    <HStack gap={3} wrap="wrap" vAlign="center">
      <TextInput
        ref={nameRef}
        label="Nome do tipo"
        isRequired
        size={controlSize}
        placeholder="Ex.: Revisão final"
        value={name}
        onChange={onNameChange}
        onEnter={onSave}
        width={240}
        status={errorStatus(fieldErrors.name)}
        isDisabled={isDisabled}
      />
      <Selector
        label="Área"
        size={controlSize}
        value={area}
        options={AREA_OPTIONS}
        onChange={onAreaChange}
        width={160}
        isDisabled={isDisabled}
        status={errorStatus(fieldErrors.area)}
      />
      <CheckboxInput
        label="Dispensa aprovação interna"
        size={controlSize}
        value={skipsInternalReview}
        onChange={onSkipsChange}
        isDisabled={isDisabled}
      />
      <CheckboxInput
        label="Tarefa guarda-chuva"
        size={controlSize}
        value={isUmbrella}
        onChange={onUmbrellaChange}
        isDisabled={isDisabled}
      />
    </HStack>
  );
}

/** Catalogue of activity types: create, rename, area and flags, reorder, archive and unarchive. */
export function ActivityTypesManager({
  types,
  showHeader = true,
}: {
  types: ActivityType[];
  showHeader?: boolean;
}) {
  const isPhone = useIsPhone();
  const [containerRef, containerWidth] = useElementWidth<HTMLDivElement>();
  const useList = isPhone || (containerWidth !== null && containerWidth < ACTIVITY_TABLE_MIN_WIDTH);
  const controlSize = isPhone ? "md" : "sm";
  const stickyColumns = useTableStickyColumns<TypeRow>({
    startKeys: ACTIVITY_STICKY_START,
    endKeys: ACTIVITY_STICKY_END,
  });
  const tablePlugins = useMemo(() => ({ stickyColumns }), [stickyColumns]);
  const runAction = useActionFeedback();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [area, setArea] = useState<ActivityArea>("service");
  const [skips, setSkips] = useState(false);
  const [umbrella, setUmbrella] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [editing, setEditing] = useState<ActivityType | null>(null);
  const [order, setOrder] = useState<{ ids: string[]; types: ActivityType[] } | null>(null);

  const active = types.filter((type) => !type.archivedAt);
  const archived = types.filter((type) => type.archivedAt);
  const serverOrder = active.map((type) => type.id);
  const differs = (ids: string[]) => ids.some((id, index) => serverOrder[index] !== id);
  const visibleOrder = order?.ids ?? serverOrder;
  if (order && order.types !== types) {
    // Forget archived positions so restored types join at the end, just like new ones.
    const ids = order.ids.filter((id) => serverOrder.includes(id));
    ids.push(...serverOrder.filter((id) => !order.ids.includes(id)));
    setOrder(differs(ids) ? { ids, types } : null);
  }
  const ordered = visibleOrder
    .map((id) => active.find((type) => type.id === id))
    .filter((type): type is ActivityType => type !== undefined);
  const orderDirty = differs(visibleOrder);

  const move = (id: string, delta: -1 | 1) => {
    const current = [...visibleOrder];
    const index = current.indexOf(id);
    const swapped = index + delta;
    if (index < 0 || swapped < 0 || swapped >= current.length) return;
    [current[index], current[swapped]] = [current[swapped]!, current[index]!];
    // Undoing a move during a save can still differ from the incoming server order.
    setOrder(differs(current) || isSaving ? { ids: current, types } : null);
  };

  const create = async () => {
    if (isSaving) return;
    if (!name.trim()) {
      setFieldErrors((errors) => ({ ...errors, name: "Informe o nome do tipo." }));
      nameRef.current?.focus();
      return;
    }
    setIsSaving(true);
    const result = await runAction(
      createActivityTypeAction({ name, area, skipsInternalReview: skips, isUmbrella: umbrella }),
      {
        errorToastId: "activity-type:create",
        hasInlineFieldErrors: true,
        success: `Tipo ${name.trim()} criado.`,
      },
    );
    setIsSaving(false);
    if (result.ok) {
      setName("");
      setArea("service");
      setSkips(false);
      setUmbrella(false);
      setFieldErrors({});
    } else {
      setFieldErrors(result.fieldErrors);
    }
  };

  const saveOrder = async () => {
    if (!orderDirty || isSaving) return;
    setIsSaving(true);
    const result = await runAction(reorderActivityTypesAction(visibleOrder), {
      errorToastId: "activity-type:reorder",
      success: "Ordem salva.",
    });
    setIsSaving(false);
    if (result.ok) setOrder((current) => current === order ? null : current);
  };

  const archive = (type: ActivityType, archivedFlag: boolean) => {
    void runAction(updateActivityTypeAction(type.id, { archived: archivedFlag }), {
      errorToastId: `activity-type:archived:${type.id}:${archivedFlag}`,
      success: archivedFlag ? `Tipo ${type.name} arquivado.` : `Tipo ${type.name} de volta.`,
    });
  };

  const columns: TableColumn<TypeRow>[] = [
    {
      key: "name",
      header: "Nome",
      width: proportional(1.4, { minWidth: 130 }),
      renderCell: ({ type }) => <Text weight="semibold">{type.name}</Text>,
    },
    {
      key: "area",
      header: "Área",
      width: proportional(1, { minWidth: 100 }),
      renderCell: ({ type }) => <Text>{AREA_LABELS[type.area]}</Text>,
    },
    {
      key: "skips",
      header: "Dispensa aprovação",
      width: pixel(130),
      align: "center",
      renderCell: ({ type }) => <Text>{type.skipsInternalReview ? "Sim" : "Não"}</Text>,
    },
    {
      key: "umbrella",
      header: "Guarda-chuva",
      width: pixel(110),
      align: "center",
      renderCell: ({ type }) => <Text>{type.isUmbrella ? "Sim" : "Não"}</Text>,
    },
    {
      key: "order",
      header: "Ordem",
      // Subir + Descer + gap + cell padding measured in Chrome; 176 px clipped both labels (#78).
      width: pixel(200),
      renderCell: ({ type }) => (
        <HStack gap={1.5}>
          <StackItem size="static">
            <Button
              size="sm"
              variant="ghost"
              label="Subir"
              aria-label={`Subir ${type.name}`}
              onClick={() => move(type.id, -1)}
            />
          </StackItem>
          <StackItem size="static">
            <Button
              size="sm"
              variant="ghost"
              label="Descer"
              aria-label={`Descer ${type.name}`}
              onClick={() => move(type.id, 1)}
            />
          </StackItem>
        </HStack>
      ),
    },
    {
      key: "actions",
      header: "Ações",
      width: pixel(196),
      align: "end",
      renderCell: ({ type }) => (
        <HStack gap={1.5} hAlign="end">
          <StackItem size="static">
            <Button
              size="sm"
              variant="ghost"
              label="Editar"
              aria-label={`Editar ${type.name}`}
              onClick={() => setEditing(type)}
            />
          </StackItem>
          <StackItem size="static">
            <Button
              size="sm"
              variant="ghost"
              label="Arquivar"
              aria-label={`Arquivar ${type.name}`}
              onClick={() => archive(type, true)}
            />
          </StackItem>
        </HStack>
      ),
    },
  ];

  return (
    <div ref={containerRef}>
    <VStack gap={5} padding={showHeader ? 6 : 0} paddingBlockEnd={6}>
      {showHeader ? (
        <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap">
          <VStack gap={0.5}>
            <Heading level={1}>Tipos de atividade</Heading>
            <Text type="supporting" color="secondary">
              O catálogo do que uma tarefa pode ser. Arquivar esconde dos seletores sem perder o histórico.
            </Text>
          </VStack>
          <Link href="/?visao=tarefas">Voltar às tarefas</Link>
        </HStack>
      ) : null}

      <Card padding={4}>
        <VStack gap={3}>
          <Text weight="semibold">Novo tipo</Text>
          <TypeFormFields
            nameRef={nameRef}
            name={name}
            area={area}
            skipsInternalReview={skips}
            isUmbrella={umbrella}
            fieldErrors={fieldErrors}
            isDisabled={isSaving}
            onNameChange={(value) => {
              setName(value);
              setFieldErrors((errors) => withoutError(errors, "name"));
            }}
            onAreaChange={(value) => {
              if (isActivityArea(value)) setArea(value);
            }}
            onSkipsChange={setSkips}
            onUmbrellaChange={setUmbrella}
            onSave={create}
          />
          <HStack hAlign="end">
            <Button size={controlSize} variant="primary" label="Criar tipo" isLoading={isSaving} onClick={create} />
          </HStack>
        </VStack>
      </Card>

      <VStack gap={3}>
        <HStack hAlign="between" vAlign="center" gap={2} wrap="wrap">
          <Text weight="semibold">Ativos</Text>
          {orderDirty ? (
            <Button size={controlSize} variant="primary" label="Salvar ordem" isLoading={isSaving} onClick={saveOrder} />
          ) : null}
        </HStack>
        {ordered.length > 0 ? (
          <Card padding={0}>
            {useList ? (
              <List hasDividers edge="bleed" density="balanced">
                {ordered.map((type) => (
                  <ListItem
                    key={type.id}
                    align="start"
                    label={<Text weight="semibold">{type.name}</Text>}
                    description={
                      <VStack gap={2}>
                        <Text type="supporting" color="secondary">
                          {`${AREA_LABELS[type.area]} · Dispensa aprovação: ${type.skipsInternalReview ? "Sim" : "Não"} · Guarda-chuva: ${type.isUmbrella ? "Sim" : "Não"}`}
                        </Text>
                        <HStack gap={2} wrap="wrap">
                          <Button
                            size={controlSize}
                            variant="ghost"
                            label="Subir"
                            aria-label={`Subir ${type.name}`}
                            onClick={() => move(type.id, -1)}
                          />
                          <Button
                            size={controlSize}
                            variant="ghost"
                            label="Descer"
                            aria-label={`Descer ${type.name}`}
                            onClick={() => move(type.id, 1)}
                          />
                          <Button
                            size={controlSize}
                            variant="ghost"
                            label="Editar"
                            aria-label={`Editar ${type.name}`}
                            onClick={() => setEditing(type)}
                          />
                          <Button
                            size={controlSize}
                            variant="ghost"
                            label="Arquivar"
                            aria-label={`Arquivar ${type.name}`}
                            onClick={() => archive(type, true)}
                          />
                        </HStack>
                      </VStack>
                    }
                  />
                ))}
              </List>
            ) : (
              <Table
                data={ordered.map((type) => ({ id: type.id, type }))}
                columns={columns}
                idKey="id"
                hasHover
                density="balanced"
                plugins={tablePlugins}
              />
            )}
          </Card>
        ) : (
          <Text type="supporting" color="secondary">
            Nenhum tipo ativo. Crie o primeiro acima.
          </Text>
        )}
      </VStack>

      {archived.length > 0 ? (
        <VStack gap={2}>
          <Text weight="semibold">Arquivados</Text>
          {archived.map((type) => (
            <HStack key={type.id} gap={2} vAlign="center" hAlign="between" wrap="wrap">
              <Text color="secondary">
                {type.name} · {AREA_LABELS[type.area]}
              </Text>
              <Button
                size={controlSize}
                variant="ghost"
                label="Desarquivar"
                aria-label={`Desarquivar ${type.name}`}
                onClick={() => archive(type, false)}
              />
            </HStack>
          ))}
        </VStack>
      ) : null}

      {editing ? (
        <EditTypeDialog type={editing} onClose={() => setEditing(null)} />
      ) : null}
    </VStack>
    </div>
  );
}

function EditTypeDialog({ type, onClose }: { type: ActivityType; onClose: () => void }) {
  const runAction = useActionFeedback();
  const [name, setName] = useState(type.name);
  const [area, setArea] = useState<ActivityArea>(type.area);
  const [skips, setSkips] = useState(type.skipsInternalReview);
  const [umbrella, setUmbrella] = useState(type.isUmbrella);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  const save = async () => {
    if (isSaving) return;
    setIsSaving(true);
    const result = await runAction(
      updateActivityTypeAction(type.id, {
        ...(name.trim() !== type.name ? { name } : {}),
        ...(area !== type.area ? { area } : {}),
        ...(skips !== type.skipsInternalReview ? { skipsInternalReview: skips } : {}),
        ...(umbrella !== type.isUmbrella ? { isUmbrella: umbrella } : {}),
      }),
      {
        errorToastId: `activity-type:update:${type.id}`,
        hasInlineFieldErrors: true,
        success: `Tipo ${name.trim()} atualizado.`,
      },
    );
    setIsSaving(false);
    if (result.ok) onClose();
    else setFieldErrors(result.fieldErrors);
  };

  return (
    <ResponsiveDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      title="Editar tipo"
      subtitle={type.name}
      footer={
        <HStack gap={2} hAlign="end" wrap="wrap">
          <Button label="Cancelar" variant="secondary" onClick={onClose} />
          <Button label="Salvar alterações" variant="primary" isLoading={isSaving} onClick={save} />
        </HStack>
      }
    >
      <TypeFormFields
        name={name}
        area={area}
        skipsInternalReview={skips}
        isUmbrella={umbrella}
        fieldErrors={fieldErrors}
        isDisabled={isSaving}
        onNameChange={(value) => {
          setName(value);
          setFieldErrors((errors) => withoutError(errors, "name"));
        }}
        onAreaChange={(value) => {
          if (isActivityArea(value)) setArea(value);
        }}
        onSkipsChange={setSkips}
        onUmbrellaChange={setUmbrella}
        onSave={save}
      />
    </ResponsiveDialog>
  );
}
