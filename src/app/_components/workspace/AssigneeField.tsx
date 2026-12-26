"use client";

import type { ComponentProps } from "react";
import { Avatar } from "@astryxdesign/core/Avatar";
import { Selector, SelectorOption } from "@astryxdesign/core/Selector";
import type { Person } from "@/data/types";
import { foldForSearch } from "@/search-text";
import { PartFailure } from "./PartFailure";

/** The choice of leaving the task with nobody: the selector keeps its values in text. */
const NOBODY = "nobody";
const NOBODY_LABEL = "Sem responsável";

/** The name or, for who has none, the e-mail. */
const nameOf = (person: Person) => person.name ?? person.email ?? "Pessoa sem nome";

/** Who a task is with, as said in a sentence. Nobody is an answer; somebody the list does not have is another one. */
export function describeAssignee(id: string | null, people: Person[]): string {
  if (id === null) return `“${NOBODY_LABEL}”`;
  const person = people.find((entry) => entry.id === id);
  if (!person) return "outra pessoa";
  return `“${nameOf(person)}${person.name && person.email ? ` (${person.email})` : ""}”`;
}

/**
 * Who is responsible for the open task (#175): the initials and the name, with a search by name. While the people cannot
 * be read (#167) the field says so, and never that the task is with nobody.
 */
export function AssigneeField({
  value,
  people,
  hasFailed,
  onChange,
  ...field
}: Pick<ComponentProps<typeof Selector>, "size" | "width" | "status"> & {
  value: string | null;
  people: Person[];
  /** The page could not read them: `people` holds the last ones that came, if any. */
  hasFailed: boolean;
  onChange: (value: string | null) => void;
}) {
  const byId = new Map(people.map((person) => [person.id, person]));
  const draw = (id: string, layout?: "inline") => {
    const person = byId.get(id);
    if (!person) return <SelectorOption label={NOBODY_LABEL} layout={layout} />;
    const name = nameOf(person);
    return (
      <SelectorOption
        // Decoration: the name is right beside it.
        icon={<Avatar name={name} size={24} tooltip={false} aria-hidden="true" />}
        label={name}
        description={person.name ? person.email : undefined}
        layout={layout}
      />
    );
  };
  const hasPeople = people.length > 0;
  return (
    <>
      {hasPeople ? (
        <Selector
          label="Responsável"
          hasSearch
          searchPlaceholder="Buscar por nome"
          placeholder="Outra pessoa"
          options={[
            { value: NOBODY, label: NOBODY_LABEL },
            // The search only looks at `label`: with the name without accents in it, "jose" finds "José".
            ...people.map((person) => {
              const words = `${nameOf(person)} ${person.email ?? ""}`;
              return { value: person.id, label: `${words} ${foldForSearch(words)}` };
            }),
          ]}
          renderOption={(option) => draw(option.value)}
          renderValue={(option) => draw(option.value, "inline")}
          value={value ?? NOBODY}
          onChange={(chosen) => onChange(chosen === NOBODY ? null : chosen)}
          {...field}
        />
      ) : null}
      {hasFailed ? (
        <PartFailure
          title={hasPeople ? "Não foi possível atualizar a lista de pessoas" : "Não foi possível carregar o responsável"}
          description={
            hasPeople
              ? "Aqui estão as que já tinham carregado. Você pode continuar editando."
              : "Ele continua como estava. Você pode editar o resto da tarefa."
          }
        />
      ) : null}
    </>
  );
}
