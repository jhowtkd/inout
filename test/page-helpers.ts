import type { ReactElement } from "react";

/**
 * A page of the app as it stands once its data comes: the page itself answers with a Suspense (#167), and React on the
 * test's side draws no server component. The fallback is what a person sees until then.
 */
export async function landed(page: ReactElement): Promise<ReactElement> {
  const { children } = page.props as { children: ReactElement };
  const read = children.type as (props: unknown) => Promise<ReactElement>;
  return read(children.props);
}

export const fallbackOf = (page: ReactElement) => (page.props as { fallback: ReactElement }).fallback;
