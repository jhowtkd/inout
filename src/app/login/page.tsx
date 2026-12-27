import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Center } from "@astryxdesign/core/Center";
import { Heading } from "@astryxdesign/core/Heading";
import { Layout, LayoutContent, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import { getAuthConfig } from "@/auth/config";
import { LOGIN_ERROR_MESSAGES, parseLoginErrorCode } from "@/auth/login-errors";
import { getCurrentSession } from "@/auth/session";

export const metadata = {
  title: "Entrar · Inout",
};

// Sign-in screen: the product name, the Google button and, when the callback redirected back with an error,
// one generic message. Already signed in visitors go straight to the work area.
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  if (await getCurrentSession()) redirect("/");

  const configured = getAuthConfig() !== null;
  const params = await searchParams;
  const error = params.error;
  const code = parseLoginErrorCode(Array.isArray(error) ? error[0] : error);
  const message = !configured ? LOGIN_ERROR_MESSAGES.config : code ? LOGIN_ERROR_MESSAGES[code] : null;

  return (
    <AppShell height="fill" variant="elevated">
      <Layout
        height="fill"
        content={
          <LayoutContent padding={6}>
            <Center height="100%">
              <Card maxWidth={440}>
                <VStack gap={4} hAlign="center">
                  <VStack gap={1} hAlign="center">
                    <Heading level={1} justify="center">
                      Inout
                    </Heading>
                    <Text type="supporting" color="secondary" justify="center">
                      Gerenciador de tarefas da agência
                    </Text>
                  </VStack>
                  {message ? <Banner status="error" title={message} role="alert" collapsible={false} /> : null}
                  {configured ? (
                    // A plain anchor on purpose: the router link would prefetch this route on sight and replace
                    // the attempt cookie of a sign-in already in progress in another tab
                    <Button
                      className="inout-login-cta"
                      variant="primary"
                      size="lg"
                      label="Entrar com Google"
                      href="/api/auth/google/login"
                      as="a"
                    />
                  ) : (
                    <Button className="inout-login-cta" variant="primary" size="lg" label="Entrar com Google" isDisabled />
                  )}
                  <Text type="supporting" color="secondary" justify="center">
                    Use sua conta Google do Workspace da agência.
                  </Text>
                </VStack>
              </Card>
            </Center>
          </LayoutContent>
        }
      />
    </AppShell>
  );
}
