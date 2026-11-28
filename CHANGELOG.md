# CHANGELOG — DoseCheck Plus v2

Formato: épico de hardening executado em lotes (ver [PRD](PRD_HARDENING_DOSECHECK_PLUS_V2.md) e [prompt](PROMPT-glp-monitor-hardening-v2.md)).

## [2.8.0] — 2026-11-28 — Dose digitável e recomendação com dose fora da escala

### Dose digitável (Nova aplicação e Editar)
- As chips da escala do medicamento continuam, e o campo manual passou a ser `type="text" inputmode="decimal"`, aceitando **vírgula ou ponto** (ex.: 3,75). Tocar numa chip preenche o campo (formato `3,75`); digitar no campo desmarca a chip.
- Validação (`parseDoseInput()`): número maior que 0. Rejeita 0, negativo, vazio, texto, `1e3`, `3,7,5` e `5mg`.
- Avisos abaixo do campo, sempre via `textContent` e **sem bloquear**: "Dose fora da escala padrão" (discreto) e, acima da máxima, "Acima da dose máxima cadastrada (X mg) — será pedida confirmação".
- **Acima da `dose_maxima` do medicamento:** o antigo bloqueio de 2× foi substituído por uma **confirmação explícita** ("Dose acima da máxima" → Revisar / Gravar mesmo assim). Só grava com confirmação, e isso é garantido na camada de dados (`validateAppFields(..., {confirmAboveMax})`, `addApp()` e `updateApp()` devolvem `code:'above_max'` sem gravar). O texto só pede conferência, sem conselho clínico.
- Gravação no mesmo formato de hoje: string com ponto (`"3.75"`), mesma unidade do medicamento. Sem mudança de schema, e as doses antigas não são tocadas.
- `saveApp()` passou a usar a função pura `addApp()` (testável).

### analyzeCase() — autorizado só para doses fora da escala
- Antes: `escala.indexOf(dAtual)` dava -1 para doses intermediárias, e saíam textos errados (3,75 mg em platô → "Platô em dose máxima (15mg)"; com efeitos intensos → "redução para 3.75mg").
- Agora: `degrauAcima` = primeiro degrau acima da dose atual; `degrauAbaixo` = último degrau abaixo. "Dose máxima" só quando não há degrau acima. **Textos clínicos iguais; `DRUGS` intocado.**
- Equivalência comprovada: `analyzeCase()` antigo (main) × novo em **264 cenários** (todas as doses da escala dos 10 medicamentos × 6 situações), cobrindo os 6 ramos (`escalar`, `manter_ou_reduzir`, `considerar_escalar`, `manter`, `reavaliar`, `cautela`), com **0 diferenças**.
- Comportamento mantido: sem degrau abaixo (1º degrau ou dose menor), a redução continua citando a própria dose atual, como já acontecia no 1º degrau.

### Preservação de dados
- Nenhuma linha de carga, migração ou armazenamento foi alterada (`migrate`, `ensureAppIds`, `loadState`, `Store`, chaves `glp_monitor`/`glp_monitor_v3`). O schema continua 5. Doses existentes só mudam se o usuário editar.

### Testes
- `test.js` com +15 testes (60 no total): regressão do `analyzeCase()` (10 mg platô → 12.5; efeitos → 7.5), 3,75 mg no platô (→ 5) e com efeitos intensos (→ 2,5), abaixo do 1º degrau (→ 2,5), acima do máximo (→ dose máxima); parsing (vírgula, ponto, 0, negativo, vazio, texto); confirmação acima do máximo no registro e na edição; Painel, adesão e relatório com 3,75; XSS; persistência.
- Verificado no navegador: chip → campo, digitar desmarca a chip, avisos, confirmação (Revisar não grava; confirmar grava), recarga mantém a dose, layout sem rolagem horizontal em 320, 360, 390 e 412 px.

### Versão
- `APP_VERSION` e `CACHE` 2.7.0 → 2.8.0 (`dosecheck-v2.8.0`). `ASSETS` igual.

## [2.7.0] — 2026-11-28 — Editar, excluir e desfazer aplicações

### Funcionalidade
- Cada aplicação (Painel → últimas 4 e aba Doses → histórico) ganhou os botões **Editar** e **Excluir**.
- **Editar** abre uma folha escura no estilo iOS com data, hora, dose (chips da escala + campo livre), local, jejum e observações preenchidos. A validação é a mesma do registro (`validateAppFields()`, agora compartilhada com `saveApp()`). O registro mantém `id` e `createdAt` e ganha `updatedAt`.
- **Excluir** pede confirmação (alerta escuro). A exclusão é **definitiva**, sem `deletedAt`.
- **Desfazer**: um toast com "Desfazer" fica 8 s na tela depois de marcar uma dose (remove o registro recém-criado) e depois de excluir uma (restaura o **mesmo objeto**, com o mesmo `id` e `createdAt`, na **posição original** do array).
- **Recálculo**: depois de editar, excluir ou desfazer, a tela visível é renderizada de novo (última dose, contagem e próxima dose, adesão e alerta do `analyzeCase()`, listas). O banner de lembrete (`Alerts`) é reavaliado na hora, sem bipe (`check(silent)`). Não existe contagem de estoque no app, então não há nada a recalcular nesse ponto.
- **Somente-leitura**: os botões aparecem esmaecidos (`aria-disabled`). Ao tocar, aparece o aviso "Modo somente-leitura: não é possível editar nem excluir aplicações. Exporte um backup em Backup." As funções puras também recusam a operação.
- `toast()` aceita uma duração opcional e não é mais escondido pelo timer de um toast anterior.

### Dados
- Sem mudança de schema (continua 5) e sem migração destrutiva. `migrate()` passa a chamar `ensureAppIds()`, que dá um `id` **determinístico** (`lg<i>-<data><hora>`) **só** aos registros que não têm `id` (`undefined`/`null`/`''`, caso dos legados v1/v2). Ids existentes nunca são reescritos, nem os numéricos (vindos de importação) nem os duplicados. Nenhum outro campo é alterado.
- Ids numéricos são comparados como texto, então podem ser editados e excluídos. Em ids duplicados, editar e excluir ficam bloqueados com aviso, para o app não alterar a dose errada.

### Service Worker
- A limpeza na ativação do `sw.js` passou a apagar só caches antigos do próprio app (`k.indexOf('dosecheck-') === 0 && k !== CACHE`). Antes apagava qualquer cache da origem. "Forçar atualização" já se limitava a `dosecheck-`.

### Publicação
- Preview em 2026-11-28 (`6b0a4ab7174f9d1aeaf830b1--doseplus.netlify.app`), testado e aprovado pelo usuário.
- Publicado em produção (doseplus.netlify.app) em 2026-11-28, a partir de pasta limpa com os 12 arquivos do `doseplus-v2.7.0-netlify.zip`. Commit `df98322` (branch `feat/editar-excluir-doses`), deploy `6b0a4babf0607598e22fe015`.

### Preservação de dados (auditoria antes do deploy, 2026-11-28)
Feita com dados reais de navegador (IndexedDB + localStorage), trocando os arquivos servidos entre a v2.6.1 (`55ecbda`) e a v2.7.0 na mesma origem. O backup de teste tinha 7 doses: 3 sem `id`, 1 com `id` numérico, 2 com `id` duplicado, 1 de outro medicamento, campo desconhecido (`extra`), notas com `<b>` e `&`, além de pesos, medidas com bioimpedância, diário e histórico de troca.

| Item | Verificação | Resultado |
|---|---|---|
| 1 | `ensureAppIds`: idempotente, determinística, só adiciona `id`, roda só depois do desbloqueio (em `unlock()`, depois de `Sec.decrypt`; com blob cifrado, `loadState`/`Store.load`/`reconcile` não migram) | ✅ (depois da correção que deixou de reescrever ids numéricos/duplicados) |
| 2 | `sw.js` e "Forçar atualização" só apagam caches `dosecheck-`; nenhum dos dois toca IndexedDB/localStorage | ✅ (depois da correção do `sw.js`) |
| 3 | Chaves inalteradas: IndexedDB `glp_monitor` / store `state` / chave `current`; localStorage `glp_monitor_v3`; PIN em `glp_monitor_sec` | ✅ (o diff contra `55ecbda` não altera nenhuma dessas linhas) |
| 4a | Atualização 2.6.1 → 2.7.0 **sem PIN**: estado, localStorage e IndexedDB (depois de gravar) comparados campo a campo com a base da 2.6.1 | ✅ 7/7 doses e todos os campos idênticos; só os 3 registros sem id ganharam `id`; ids numérico e duplicados intactos; histórico com 7 itens; relatório renderiza |
| 4b | Atualização 2.6.1 → 2.7.0 **com PIN/AES** | ✅ antes do desbloqueio, nada é migrado (estado vazio, blob intocado); depois do desbloqueio, diferença zero contra a base; dados recifrados no localStorage e no IndexedDB, sem texto claro |
| 5a | Rollback: dados gravados pela 2.7.0 (edição com `updatedAt`, exclusão, ids gerados) abertos na 2.6.1 **sem PIN** | ✅ estado idêntico byte a byte; Painel, Doses, Relatório, Peso, Medidas e Backup renderizam sem erro; adesão calculada |
| 5b | Rollback **com PIN/AES** | ✅ desbloqueio ok, estado idêntico, sem erros de JS; ao gravar de novo na 2.6.1, `updatedAt` e ids se mantêm |

Erros no console durante o teste: só os do ambiente (registro de SW indisponível no navegador embutido e aviso de `frame-ancestors` via `<meta>`, que já existia). Nenhum vem do app.

### Segurança (XSS)
- `a.dose` agora passa por `esc()` em `timelineApp()`, no herói do Painel e no relatório SOAP ("Posologia atual" / "Dose atual").
- O texto do banner de lembrete (`Alerts.showBanner`) passa por `esc()`. Antes, `last.dose` entrava cru no `innerHTML`.
- O modal de edição usa só `value`/`textContent`. Os botões usam `data-app-id` escapado e um listener delegado, sem `onclick` com dado do usuário.

### Versão / Service Worker
- `APP_VERSION` e `CACHE` passaram de `2.6.1` para `2.7.0` (`dosecheck-v2.7.0`). `ASSETS` não mudou (nenhum arquivo novo).
- Verificado no Chrome: com a v2.6.1 instalada e os arquivos trocados pelos da v2.7.0, a 1ª abertura já serve o `index.html` novo (navegação network-first). O SW novo fica em espera e o banner "Nova versão disponível" aparece. Depois de "Atualizar", só o cache `dosecheck-v2.7.0` permanece.

### Testes
- `test.js`: +8 testes cobrindo editar com recálculo da próxima dose e da adesão (67% → 100%), rejeição de dados inválidos, desfazer marcação recente, excluir e restaurar na mesma posição com o mesmo `createdAt`, bloqueio em somente-leitura, ids legados determinísticos, XSS na lista e persistência `Store.save` → `Store.load`. Total: 43 passam.

### Trade-offs
- O "Desfazer" só existe enquanto o toast está visível (8 s) e na mesma sessão. Depois disso a exclusão é permanente; para recuperar, só com backup.
- Se uma nova ação mostrar outro toast, o "Desfazer" anterior expira. A operação anterior já estava salva.
- O modal é escuro dentro de um app claro, por pedido explícito. Os destaques usam o teal (`--tg-glow`) da paleta.

## [Docs] — 2026-11-03 — Documentação alinhada ao estado atual

- README: nomes do produto, stack real (IndexedDB + espelho, SRI), funcionalidades de pausa/PIN/backup/atualização, seção de Deploy (conta, projeto, lista exata do zip, aviso contra `netlify deploy --dir=.`), checklist de versão, dados e migração (schema 5), testes.
- AGENTS.md: site/repositório/versão, arquivos novos, `Store`/`Sec`/`applicationPauses`/schema 5, épico de segurança marcado como concluído, testes 1→5 e checklist de release/deploy.
- CLAUDE.md: atalho de release/deploy e links para prompt v2.6.1 e CHANGELOG.
- PRDs e prompts: status (concluído/em execução) com o que já foi entregue; conteúdo original preservado como registro.
- `test.js`: cabeçalho de cobertura atualizado (sem mudança de teste).
- `PRD_VIANEXX…md` e `.vscode/settings.json` voltaram às quebras de linha LF do repositório (o editor tinha convertido para CRLF; conteúdo idêntico).

## [2.6.1] — 2026-11-03 — Versão visível, atualização forçada e ícones do navegador

### Versão e atualização
- `APP_VERSION` `2.5.0` → `2.6.1` (estava desatualizada e sem uso). Agora aparece no rodapé do Painel e no card "Atualização de app" das Preferências, junto com o cache do SW ativo (lido via `caches.keys()`; a linha some se não houver acesso). Tudo via `textContent`.
- "Verificar" mostra o resultado no próprio card: "Você está na versão mais recente (v2.6.1)" ou "Nova versão disponível — toque em Atualizar". O banner do topo agora só aparece quando há versão nova (antes piscava "✓ Versão atualizada"/"⚠ Erro" com o botão "Atualizar agora" sem função).
- Novo botão **"Forçar atualização"** com modal de confirmação: remove os registros do SW, apaga só os caches com prefixo `dosecheck-` e recarrega. **Não toca em `localStorage`, `sessionStorage` nem IndexedDB.** Botão desabilitado quando `navigator.onLine` é falso.

- **Marcador visual da atualização:** círculo vermelho (`--tg-rose`) em volta do símbolo da marca no cabeçalho, para confirmar de relance que a v2.6.1 carregou. Só CSS (`.brand-mark::after`); remover quando não for mais necessário.

### Service Worker
- Cache `dosecheck-v2.6` → `dosecheck-v2.6.1`; `ASSETS` inclui `apple-touch-icon.png`, `favicon-16.png`, `favicon-32.png`, `favicon.ico`.
- Navegação (`req.mode === 'navigate'`) passa a ser **network-first** com fallback ao cache (`index.html`), para um deploy novo aparecer já na 1ª abertura com rede. Assets locais e CDN seguem stale-while-revalidate.

### Ícones e metadados
- `apple-touch-icon.png` 180×180 **opaco** sobre fundo sand `#F5F1EA` (sem cantos pretos no iOS); `favicon-16/32.png` + `favicon.ico` (16/32/48); `og-image.png` 1200×630.
- `<head>`: `rel="icon"`, `apple-touch-icon` 180, `meta description` e `og:title/description/type/image` (`https://doseplus.netlify.app/og-image.png`). CSP inalterada (`img-src 'self'` já cobre).
- `manifest.json`: `"id": "./"`.

### Sincronia de versão
- Pasta do projeto e pacotes de deploy renomeados para o nome real do site (`doseplus.netlify.app`): pasta `doseplus/`, zips `doseplus-vX.Y.Z-netlify.zip`.
- `test.js`: falha se `APP_VERSION` ≠ sufixo do `CACHE` do `sw.js` ou se algum arquivo de `ASSETS` não existir. AGENTS/CLAUDE/README atualizados.

### Publicação
- Publicado em produção (doseplus.netlify.app) em 2026-11-03 a partir de pasta limpa com o conteúdo do zip; commit `53968e1`.

### Trade-offs
- Quem está na v2.6.0 ainda precisa tocar em "Atualizar" no banner uma vez: a estratégia network-first só vale depois que o SW v2.6.1 estiver ativo.
- "Forçar atualização" sem rede deixaria o app sem cópia offline até reconectar — por isso o botão é bloqueado offline e o modal avisa.
- `og:image` usa URL absoluta do domínio `doseplus.netlify.app`; outro domínio exige ajuste.
- `og-image.png` não entra no pré-cache (só serve para pré-visualização de links).
- Sem alteração em `analyzeCase()`, `DRUGS`, schema (segue 5) ou chaves de storage.

## [2.6.0] — 2026-11-02 — Otimização mobile (somente layout)

- Card "Última aplicação": a tag do medicamento deixou de ser `position:absolute` no mobile e entra no fluxo, sem sobrepor o rótulo nem o anel de dias (360px/320px).
- Cabeçalho: o bloco de texto da marca aceita encolher (`min-width:0`), evitando que o seletor de medicamento cubra o subtítulo em 320px.
- Barra de abas: fade na borda direita + padding para sinalizar que há mais abas ao rolar (Canetas/Backup ficavam cortadas sem indicação).
- `100vh`/`90vh` ganharam fallback `100dvh`/`90dvh` (barra do navegador mobile).
- Fontes mínimas: abas 10px, rótulos de estatística 11px, anel 10px.
- Manifest: ícone `maskable` dedicado (`icon-maskable-512.png`, com margem de segurança), separado dos ícones `any`.
- Cache do Service Worker `dosecheck-v2.5` → `dosecheck-v2.6`.
- Sem alteração em `analyzeCase()`, `DRUGS`, schema ou dados salvos.

## [2.5.0] — 2026-07-20 — Pausa e retomada de aplicações

### Controle de aplicações
- Nova ação para **pausar apenas as aplicações** do medicamento atual, preservando peso, medidas, bioimpedância, diário e todo o histórico anterior.
- Pausa registra data, motivo e anotação opcional; retomada registra data e anotação separada.
- Controle isolado por medicamento, com histórico visível na tela de doses e incluído nos relatórios, backup JSON e exportação CSV.
- A prévia de importação e a limpeza de dados contabilizam também o histórico de pausas.
- Durante a pausa, novos registros e alertas da aplicação ficam suspensos; os demais acompanhamentos continuam disponíveis.
- Após a retomada, o calendário aguarda a **primeira nova aplicação** antes de reativar alertas, evitando marcar como atrasado o intervalo em que o tratamento esteve pausado.

### Compatibilidade, segurança e validação
- Schema `4 → 5` com migração aditiva de `applicationPauses`, sem alterar aplicações ou dados clínicos existentes.
- Datas inválidas/futuras são rejeitadas; uma pausa retroativa não pode anteceder a última aplicação já registrada.
- Datas padrão passam a usar o calendário local do aparelho, evitando avançar um dia no período noturno por conversão UTC.
- Novas aplicações recebem `createdAt` para distinguir corretamente uma dose pós-retomada de outra dose antiga registrada na mesma data.
- Campos livres da pausa limitados a 500 caracteres e escapados antes de entrar em HTML.
- Cache do Service Worker atualizado de `dosecheck-v2.4` para `dosecheck-v2.5` para distribuir a nova interface offline.
- Deploy manual da Netlify recebe `_headers` no diretório público e `no-cache` em `/`, `index.html` e `sw.js`, reduzindo o risco de a PWA continuar servindo a versão anterior.

### Testes
- Cobertura de migração 1→5, isolamento por medicamento, preservação dos acompanhamentos, retomada, datas inválidas e espera da primeira dose pós-retomada.

### Trade-off clínico
- `analyzeCase()` e suas regras revisadas não foram alterados. Depois da primeira dose pós-retomada, um intervalo longo causado pela pausa ainda pode aparecer na métrica histórica de adesão; excluir esse período exige validação clínica específica antes de mudar o motor.

## [Hardening · Lote C] — 2026-06-15 — Cripto + Share + Export + SW

### Criptografia opcional em repouso (Tarefa C1 · LGPD art. 11)
- Módulo **`Sec`**: PBKDF2 (`crypto.subtle`, **310.000 iterações**, salt 16 bytes) → AES-GCM 256, **IV aleatório por escrita**.
- Opção **"Proteger dados com PIN"** (4–8 dígitos) nas Preferências (`#pin-toggle-btn`).
- PIN ativo → `Store.save` grava **cifrado** em localStorage e IndexedDB (nada legível em DevTools).
- **Tela de desbloqueio** (`#lock-screen`) antes de renderizar dados; **5 erros → 30s de backoff persistido** entre reloads (`glp_monitor_sec`).
- **Sem recuperação de PIN** (explícito na UI). Export continua em claro mediante PIN; **JSON exportado não contém PIN/salt/IV**.
- **PATCH C — ordem no boot**: desbloquear → migrar → re-cifrar. Migração que falha mantém o **blob cifrado original** intacto (modo somente-leitura).

### Compartilhamento seguro (Tarefa C2)
- **WhatsApp/e-mail sem dados clínicos na URL** — apenas mensagem-resumo + instrução para anexar o PDF.
- **Web Share API** (`navigator.share` com `files`): `sharePDF()` gera `File` via `doc.output('blob')` e compartilha o PDF como anexo. Fallback: download + instrução manual.

### Integridade de backup/export (Tarefa C3)
- Export ganha **envelope** `{ app, schema, exported_at, checksum (SHA-256 do payload), data }`.
- Import valida envelope, **checksum**, `schema ≤ atual` e estrutura; corrompido → mensagem clara, **nada sobrescrito** (`buildExportEnvelope`/`parseImportEnvelope`).
- Lembrete de backup já existente preservado.

### Service Worker (Tarefa C4)
- Cache **`dosecheck-v2.3` → `dosecheck-v2.4`**; pré-cache de manifest/ícones.
- **Stale-while-revalidate** estendido aos CDNs (jsdelivr/cdnjs/fonts) — cacheia respostas CORS; cache-first para assets locais.
- Toast "Nova versão disponível" via `controllerchange` (mantido).

### Testes (suite completa)
- Envelope/checksum: roundtrip + corrupção de checksum + adulteração de payload + schema futuro.
- **Regressão `analyzeCase()`**: Mounjaro 27 semanas, 10mg, platô → recomenda **escalada para 12.5mg** (motor clínico inalterado).
- `node test.js` → **`Passou: 26 | Falhou: 0 | Pendente: 0`**.

## [Hardening · Lote B] — 2026-06-15 — Camada de dados + migração versionada

### Persistência — módulo `Store` (Tarefa B1)
- **IndexedDB primário** (db `glp_monitor`, store `state`, key `current`) + **espelho `localStorage`** (`glp_monitor_v3`).
- API assíncrona e plugável (adapter remoto futuro): `Store.load/save/export/import`, `_open/_get/_put`, `reconcile`.
- **Escrita dupla**: `localStorage` síncrono (recuperação imediata) + IndexedDB com **debounce 300ms** (durável). Consistência: IndexedDB é a fonte da verdade; `localStorage` é espelho descartável.
- **`Store.reconcile()`** no boot: recupera de eviction (localStorage apagado mas IndexedDB intacto) e re-renderiza.
- **`navigator.storage.persist()`** no primeiro save + **badge** nas Preferências (`#persist-badge`) com estado real (`persisted()`): durável / sem persistência / não suportado. Retorno `false` tratado.

### Migração versionada (Tarefa B2)
- **`SCHEMA_VERSION = 4`** + **`MIGRATIONS` {1,2,3}**, cada uma pura e idempotente; estado ganha campo `_v`.
- `loadState()` infere a versão de origem pela chave (`tg_monitor_v1`→1, `tg_monitor_v2`→2, `glp_monitor_v3`→3) e roda até v4.
- **Backup pré-migração** (`snapshotBackup`): snapshot síncrono em `glp_monitor_backup_v{N}` (localStorage) + espelho IndexedDB; mantém os 2 últimos.
- Importação automática das chaves legadas com remoção após sucesso.
- **Falha de migração não destrói** (`migrate` try/catch): mantém o dado original, ativa **modo somente-leitura** (`_readOnly`), `persist()` bloqueia escrita e avisa o usuário.

### Testes (acumulado)
- Migrações 1→4 com **fixtures reais** de v1/v2/v3 (sem perda + idempotência + fixture inválida).
- **PATCH D**: shim de IndexedDB em memória no harness; round-trip Store + falha parcial (localStorage falha / IndexedDB mantém íntegro).
- `node test.js` → `Passou: 20 | Falhou: 0`.

### Trade-offs / notas
- Boot permanece **síncrono** (pinta da cópia `localStorage`) e o IndexedDB **reconcilia depois** — evita reescrever 11 call-sites de `persist()` para async e mantém a UI instantânea.
- Backup pré-migração priorizado em `localStorage` (síncrono, confiável no instante da migração) e espelhado no IndexedDB.

## [Hardening · Lote A] — 2026-06-15 — XSS + CSP + SRI

### Segurança — Sanitização (Tarefa A1)
- **Nova função `esc(str)`** — escapa `& < > " '` antes de qualquer interpolação em `innerHTML`.
- **`esc()` aplicado** em todos os pontos onde dado do usuário entra em HTML:
  - `renderDashboard()` — saudação (`nome`).
  - `timelineApp()` — `local`, `time`, `notes`.
  - lista de quiz — `notas`.
  - `buildSOAPHTML()` — `nome`, `medico`, `crm`, `notas` do diário, `local`/`dose`/`time` das aplicações, linha de assinatura.
  - Campos de medidas/bioimpedância confirmados como numéricos (`parseFloat`) — sem risco de XSS, não exigem escape.
  - Saídas de PDF (`doc.text`, jsPDF) não são HTML → fora do escopo de XSS.

### Segurança — Validação de entrada (Tarefa A1)
- **Novos helpers `clampNum`, `clampStr`, `clampSave`** (validador testável).
- Limites aplicados nos saves:
  - `savePeso` — peso 20–400 kg; rejeita data futura.
  - `saveApp` — `notes` ≤ 500, `local` ≤ 60; dose > 0 e ≤ `dose_maxima × 2`.
  - `saveQuiz` — `notas` ≤ 500.
  - `saveCfg` — `nome`/`email` ≤ 120, `medico` ≤ 120, `crm`/`tel` ≤ 40, `peso_inicial` 20–400.

### Segurança — CSP (Tarefa A2)
- **Meta `Content-Security-Policy`** restritiva adicionada ao `<head>`.
  - `script-src` permite `'unsafe-inline'` — **necessário** pelo modelo single-file (todo JS e handlers inline). Documentado em comentário.
  - `connect-src 'self' blob:` — inclui `blob:` proativamente para jsPDF/Web Share (PATCH B); `'self'` porque o app é offline/local.
  - `img-src 'self' data: blob:`, `font-src` Google Fonts, `frame-ancestors 'none'`, `base-uri 'self'`.

### Segurança — SRI (Tarefa A2 · PATCH A)
- **`integrity` (sha384) + `crossorigin="anonymous"`** nas 3 tags CDN, com **hashes reais** calculados contra os arquivos das versões fixadas:
  - Chart.js 4.4.1 → `sha384-9nhczxUqK87bcKHh20fSQcTGD4qq5GhayNYSYWqwBkINBhOfQLg/P5HG5lF1urn4`
  - jsPDF 2.5.1 → `sha384-JcnsjUPPylna1s1fvi1u12X5qjY5OL56iySh75FdtrwhO/SWXgMjoVqcKyIIWOLk`
  - PapaParse 5.4.1 → `sha384-D/t0ZMqQW31H3az8ktEiNb39wyKnS82iFY52QPACM+IjKW3jDUhyIgh2PApRqJZs`
- **Reverificação** (rodar antes de qualquer bump de versão de lib):
  ```sh
  curl -s https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js        | openssl dgst -sha384 -binary | openssl base64 -A
  curl -s https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js       | openssl dgst -sha384 -binary | openssl base64 -A
  curl -s https://cdnjs.cloudflare.com/ajax/libs/PapaParse/5.4.1/papaparse.min.js   | openssl dgst -sha384 -binary | openssl base64 -A
  ```

### Resiliência — Fallback de CDN (Tarefa A2)
- **`checkCDN()`** detecta `typeof Chart/jspdf/Papa === 'undefined'` (SRI mismatch ou offline sem cache) e substitui `<canvas>` por aviso, em vez de quebrar com exception.

### Testes
- **Nova suite `test.js`** (Node, zero-dependência): extrai o JS inline via `vm` + stubs de DOM.
- Lote A coberto e **verde**: `esc()` contra 5 payloads XSS + escape canônico + idempotência + não-string; validação de ranges (`clampSave`). Scaffolds marcados para Lotes B e C.
- Rodar: `node test.js` → `Passou: 11 | Falhou: 0`.

### Trade-offs / notas
- `'unsafe-inline'` em `script-src` é uma concessão consciente ao modelo single-file; mitigado por SRI nos scripts externos e ausência de `eval`/origens de terceiros para script.
- SRI com hash real **fixa as versões** das libs — qualquer atualização exige recalcular os hashes (comandos acima).
- Pendente para o deploy: validação manual do PATCH B (gerar PDF + Web Share sob a CSP) será fechada no Lote C, onde a Web Share entra; a geração de PDF já passa com `connect-src ... blob:`.
