# Importação local do ClickUp

Execute na janela de corte, com a imagem nova e o banco migrado até **0006**.
Faça o backup antes (seções 8 e 9 de [deploy](deploy.md)). Suspenda edições e novos logins
durante o corte. A transação bloqueia escritas nas tabelas de usuários, clientes, frentes,
tarefas e eventos, inclusive no ensaio. Leituras comuns seguem disponíveis.

Não há chamada à API nem download de anexos. Mantenha os CSVs e os relatórios **fora do
repositório**. No exemplo, o usuário `node` da imagem precisa ler os dois arquivos e escrever
no diretório privado `/srv/hub-import/relatorios` já criado no host. Use arquivos JSON novos
a cada execução: se o destino existe, a operação falha e a transação é desfeita.

## Produção

Na pasta do Compose, com o ambiente de produção já configurado:

```bash
docker compose run --rm \
  -v /srv/hub-import/clickup.csv:/import/clickup.csv:ro \
  -v /srv/hub-import/pessoas.csv:/import/pessoas.csv:ro \
  -v /srv/hub-import/relatorios:/relatorios \
  migrate node dist/import/clickup-cli.js /import/clickup.csv \
  --people /import/pessoas.csv --dry-run --report /relatorios/ensaio.json
```

O ensaio grava e desfaz, sem consumir números IN. Confira as contagens, os IDs achatados,
as divergências, os nomes sem usuário, os status desconhecidos e as recusas **antes** de prosseguir.
Uma linha recusada não impede a importação das demais. O número do registro começa em 1 após o
cabeçalho e não é número de linha física. Erro de arquivo inteiro, banco ou escrita do relatório
interrompe a operação. O JSON é escrito antes do commit: só considere concluído se o comando
terminar com código 0. Não publique a saída: ela inclui nomes, IDs e status desconhecidos.

```bash
docker compose run --rm \
  -v /srv/hub-import/clickup.csv:/import/clickup.csv:ro \
  -v /srv/hub-import/pessoas.csv:/import/pessoas.csv:ro \
  -v /srv/hub-import/relatorios:/relatorios \
  migrate node dist/import/clickup-cli.js /import/clickup.csv \
  --people /import/pessoas.csv --report /relatorios/importacao.json
```

- O CSV de pessoas é UTF-8 com cabeçalho `nome,email`. Confira os endereços antes de executar.
  Remova a montagem e a opção `--people` se não for atribuir tarefas. **Sem esse arquivo, inclusive
  numa reimportação, as tarefas sincronizadas ficam sem responsável**. Só o primeiro nome pode
  receber a tarefa; todos são preservados na descrição e contados se não resolvidos.
  Homônimos com endereços diferentes e e-mails com mais de um usuário não recebem atribuições.
- No primeiro acesso, o vínculo exige e-mail verificado, de domínio permitido e igual ao cadastrado
  (ignorando caixa, sem aliases), e um único candidato sem identidade Google. O `hd` também precisa
  estar na lista explícita de `GOOGLE_ALLOWED_DOMAIN` (por exemplo `example.com,example.org`).
  Veja a seção 6 do roteiro de deploy.
- Clientes ativos são comparados sem acentos, caixa ou espaços. Nas frentes e pessoas, espaços internos separam palavras.
  Uma pasta inicial vazia recusa a raiz e nunca promove uma subpasta a cliente. Filhos que herdariam um cliente arquivado são recusados. Uma raiz precisa de cliente e
  frente não ambíguos. Filhos herdam ambos. A raiz tem profundidade 0: em A → B → C → D → E,
  C, D e E ficam sob B, no máximo de dois níveis abaixo de A.
- Cada Task ID identifica uma tarefa. Repetir sincroniza todas as linhas válidas não editadas,
  mesmo sem mudança de conteúdo, sem duplicar o evento de criação. Não há exclusão. Tarefas
  editadas no Hub ficam intactas. Se uma mudança de pai ou frente quebraria a hierarquia de uma
  tarefa preservada ou ausente, a transação inteira é desfeita. Confira a árvore antes de repetir.
- O importador guarda o texto completo. O editor aceita 200 caracteres no título e 25.000
  na descrição. Quando um campo importado excede esse limite, é possível corrigir o texto
  até o tamanho já salvo, sem cortar o histórico.
  Datas usam milissegundos, não as colunas Text. O Hub não tem coluna para Start Date.
  Para desfazer uma execução já confirmada, restaure o backup em banco novo e confira antes de trocar.

## Desenvolvimento

Com Postgres de desenvolvimento migrado e somente as fixtures fictícias:

```bash
pnpm import:clickup test/fixtures/clickup-sample.csv --people test/fixtures/clickup-people.csv --dry-run
pnpm build:node
node --env-file=.env dist/import/clickup-cli.js test/fixtures/clickup-sample.csv --people test/fixtures/clickup-people.csv --dry-run
```
