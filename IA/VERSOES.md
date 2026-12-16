# Versões

O número da versão do app fica em `src-tauri/tauri.conf.json` (`"version"`). O instalador gerado leva esse número no nome (ex.: `Bullet Point_0.1.0_x64-setup.exe`).

Formato: a mudança mais recente fica no topo. Cada item diz o que mudou **para quem usa o app**.

## [Não publicado]

(nada ainda)

## 0.1.16 (2026-12-16)

### Corrigido
- **Destravamento definitivo da sincronização (Google Agenda + Nuvem)**:
  - Descarta automaticamente filas residuais de exclusão em massa deixadas pela v0.1.14 e impede o `push()` de enviar alterações ou `DELETE` para agendas desmarcadas.
  - Adicionados timeouts na renovação de token do Google (15s no Rust) e na autenticação do Supabase (20s), garantindo que nenhum erro de rede segure o estado `Sincronizando…`.
  - Diálogo **Conta Google** agora mostra explicitamente qual serviço está sincronizando (`Google Agenda`, `Nuvem` ou ambos).

## 0.1.15 (2026-12-16)

### Corrigido / Melhorado
- **Sincronização do Google Agenda (padrões oficiais + fim do travamento)**:
  - Desmarcar uma agenda em **Conta Google** agora limpa apenas as cópias locais sem enfileirar exclusões no Google, na Nuvem ou na Lixeira (corrige o travamento em `Sincronizando…` ao desativar/reativar agendas).
  - Eventos sincronizados passam a ser gravados em **lote único por agenda** (`bulkPut`/`bulkDelete` em 1 transação), deixando o sync com múltiplas agendas muito mais rápido e sem travar a interface.
  - Adicionados **retry com backoff exponencial** em `429`/`5xx`, recuperação limpa de `410 Gone`, limite seguro de paginação, enfileiramento de nova passada se o usuário alterar agendas durante um sync, atualização instantânea de tópico ao trocar a tag da agenda e **timeout de 20s** também no Cloud Sync (Supabase).

## 0.1.14 (2026-12-16)

### Novo
- **📅 Calendário — Recorrência completa estilo Google Calendar**: dropdown com presets (*Todos os dias*, *Semanal*, *Mensal*, *Anual*, *Seg a Sex*) + modal **Recorrência personalizada** (intervalo, dias da semana `D S T Q Q S S`, terminar em *Nunca / Em data / Após N ocorrências*), vinculação em série (`seriesId`) inclusive para eventos vindos do Google Calendar com detecção automática na edição, e diálogo **Editar / Excluir evento recorrente** (*Este evento*, *Este e os eventos seguintes*, *Todos os eventos*).
- **📅 Calendário — Multi-agendas do Google Calendar**: sincronize agendas secundárias (ex.: Faculdade, Trabalho, Dia-a-Dia), escolha qual tópico vincular a cada agenda, herde automaticamente as cores, eventos que cruzam a meia-noite (`endDate`), local, descrição, link do Meet, convidados, disponibilidade e lembretes, com ícone global colorido do Google.
- **📅 Calendário — Interações estilo Google Calendar**: 1 clique mostra popover simplificado (com endereço clicável que abre no **Google Maps** e link de videoconferência/Meet no navegador), 2 cliques abre o modal de edição completo, duplo clique em horário vazio cria evento, arraste com passos de **10 em 10 minutos** (inclusive cruzando dias) e redimensionamento da duração arrastando a borda inferior do bloco (`ns-resize`).
- **✎ Notas & 📅 Calendário — Editor visual unificado (WYSIWYG)**: formatação visual sem símbolos Markdown (`**` / `#`) compartilhada entre **Notas** e a **Descrição** do Calendário, com **Tamanho (`Normal` / `Médio` / `Grande`)**, **Negrito**, **Itálico**, **Sublinhado (`Ctrl+U`)**, **Código**, **Listas**, **Checklists**, **Seletor de Emojis (`☺`)**, **Remover formatação (`Tₓ`)**, destaque de botões ativos em tempo real e alternador opcional `MD`.
- **🎨 Paleta global unificada**: todas as 11 cores oficiais do Google Calendar incorporadas à paleta global do app (19 cores com nomes em português em Tópicos e no bloco de cores do Calendário, destacando a cor atual do evento).
- **🗑 Lixeira + ↩ Desfazer (`Ctrl+Z`) / ↪ Refazer (`Ctrl+Y`) globais**: qualquer tarefa, evento, nota ou hábito excluído vai para `⋯ → 🗑 Lixeira` (guardado por 30 dias com restauração em 1 clique); `Ctrl+Z` e `Ctrl+Y` desfazem/refazem ações individuais ou em lote (séries recorrentes) com toast de confirmação.
- **🔍 Busca global (`Ctrl+K`)**: encontre e abra Notas, Tarefas, Eventos, Hábitos e Tópicos de qualquer tela.
- **⌨ Atalhos globais configuráveis**: grave novas combinações direto em `⋯ → Atalhos globais` com botão *Restaurar padrão*.
- **⏱ Foco → • Diário & ✎ Notas → ⏱ Foco**: opção para marcar a tarefa como concluída direto no check-in pós-foco e botão `▶` nos checklists das Notas para iniciar o foco em 1 clique.

### Melhorado / Corrigido
- **Zero "piscar" ao soltar resize/drag**: layout otimista na grade de janelas (`WorkspaceCanvas`) e no redimensionamento de eventos elimina o retorno breve ao tamanho anterior enquanto o banco local grava.
- **Timeout da sincronização do Google Agenda** aumentado de 8s para 20s, evitando falhas em conexões mais lentas ou com várias agendas.
- **Notificações no modal do Calendário** com padrão `🔕 Não notificar` (e opções de `5 min` até `1 dia`).

## 0.1.13 (2026-12-11)

### Novo
- **📅 Calendário — Visão Mês em mosaico de quadrados (`⊞ Blocos`)**: bloquinhos coloridos proporcionais (`14px`–`26px`) na cor do tópico com micro-ícones SVG (`○` Evento, `⏱` Foco, `★`/`✓`/`•` Tarefa) e selo quadrado `+N` sem cortar fileiras (com alternador `⊞ Blocos` / `☰ Lista` no menu de Camadas).
- **📅 Calendário — Modal flutuante padrão Google Calendar**: abre no botão `＋`, ao clicar num horário vazio na Semana ou no duplo clique do Mês, liberando o painel lateral inteiro para a lista do dia — já com campo opcional de *Descrição ou local*.
- **📅 Calendário — 24 horas completas (`00:00 → 23:00`)** com auto-scroll para perto da hora atual e **dias adaptativos na largura (`7 → 1` dia)** mantendo no mínimo `105px` de leitura por coluna.
- **🪟 Redimensionamento pelo canto inferior esquerdo (`sw`)** ativado em todas as janelas.

### Melhorado / Corrigido
- **📅 Calendário — Post-its e escala vertical `60px/h` (`1px = 1 min`)**: hierarquia Google Calendar (**Título → Horário `início – fim` → Descrição/nota**), altura total em tela cheia (removido limite de `360px`), painel lateral sem horários duplicados, ações `✎`/`✕` flutuantes no hover, clique que rola suavemente até o bloco no calendário, divisória lateral sem flicker com proporção (`%`) preservada entre janela pequena e tela cheia, e espaçamento/alinhamento corrigidos na visão **Agenda** e em **Blocos de foco**.
- **Menu `⋯` instantâneo no app instalado**: consulta de inicialização com o Windows (`autostart_status`) movida para thread assíncrona sem janela de console + cache em memória no frontend, eliminando o engasgo ao abrir/fechar o menu.

## 0.1.12 (2026-12-09)

### Melhorado
- **📅 Calendário (Semana e painel lateral)**:
  - **Sobreposição estilo Google Calendar**: eventos e blocos de foco no mesmo horário agora ficam lado a lado em colunas proporcionais, sem sobrepor texto.
  - **Blocos de foco limpos e táteis**: preenchimento colorido sólido, exibição direta do título sem poluição de horário interno, hover com elevação e seleção sincronizada com o painel lateral (mostrando avaliação e nota da sessão).
  - **Divisor arrastável**: arraste a divisória vertical entre a grade e o painel lateral para ajustar a largura como preferir.

## 0.1.11 (2026-12-09)

### Novo
- **Modelos de tela (`⊞ Modelos`) estilo Unity/Photoshop**: 5 presets prontos com mini-mapa SVG (**🖥 Estação 4 Colunas**, **🎯 Foco Profundo**, **📅 Planejamento**, **🚀 Comando Completo**, **📊 Revisão & Análise**), aplicáveis na aba atual ou abrindo uma nova aba.
- **YouTube — Modo Lateral (`◨`)**: vídeo em altura cheia à esquerda com painel lateral rolável de playlist/memória à direita (estilo YouTube).
- **Virada automática do dia (`useToday()`)**: todas as janelas baseadas em data (`Hoje`, `Diário`, `Calendário`, `Hábitos`, `Foco`, `Gráficos`) atualizam automaticamente à meia-noite ou ao acordar o PC da suspensão.
- **Interações entre módulos ("tudo vinculado")**:
  - **Diário ↔ Calendário**: navegar de data no Diário acompanha no Calendário e vice-versa.
  - **Foco ↔ YouTube**: opção no `⚙` do Foco para dar play ao iniciar Foco, pausar na Pausa e carregar automaticamente a playlist vinculada ao tópico.
  - **Foco ↔ Hábitos**: concluir sessão de Foco de um tópico soma automaticamente os minutos nos hábitos ativos do mesmo tópico com unidade em `Minutos`.
  - **Foco → Calendário (unificado)**: sessões de foco com tópico aparecem na cor da tag no **Calendário** (Semana, Mês, Agenda e painel lateral); quando o nome coincide com uma tarefa/evento do dia, os horários e duração (`⏱ 12:20–12:45`) são anexados na própria tarefa sem duplicar itens.
  - **Diário / Hoje → Foco em 1 clique**: clicar em `▶` na tarefa já carrega e inicia o cronômetro se o Foco estiver parado.
  - **`[[Nome da Nota]]` clicável** no **Diário**, **Hoje** e **Calendário**: abre (ou cria) a nota direto em **✎ Notas**.
- **Atualização automática integrada (`tauri-plugin-updater`)**: verifica automaticamente novas versões nas Releases do GitHub, baixa em segundo plano com progresso e reinicia o app já atualizado (também disponível em `⋯ → Verificar atualizações`).

### Corrigido / Melhorado
- **Hover sem cortar texto**: botões de ação em **Foco**, **Diário** e **Hoje** agora aparecem como overlay no hover, deixando a tag de tópico alinhada à direita e liberando espaço para o texto.
- **Menu `⋯` em Hábitos**: renderizado via portal para nunca ser cortado à esquerda quando o painel lateral estiver estreito.

## 0.1.10 (2026-12-08)

### Novo
- **Todos os 9 módulos do Bullet Point concluídos!**
- **Módulo ⏱ Foco**:
  - Anel circular SVG animado, abas limpas (**Pomodoro · Cronômetro · Pausa**) e presets rápidos (`15m`, `25m`, `50m`, `90m` / pausas `5m`, `10m`, `15m`).
  - Ciclo automático de Pomodoro (`● ● ○ ○`) com pausa curta/longa, auto-início configurável no `⚙` e botão **`+5m`** para estender o bloco sem quebrar a sessão.
  - Meta diária editável no topo, **som ambiente offline** via Web Audio API (**Chuva**, **Ruído Marrom**, **Ruído Rosa** com pausa automática no intervalo), **check-in pós-sessão** (`🎯 Focado / 😐 Médio / 😵 Distraído` + nota), registro **`+ Manual`** com hora de início e término, e edição inline (`✎`) de sessões gravadas.
- **Módulo • Diário (método BuJo)**:
  - **Rapid Logging por prefixo** (`- ` nota, `o HH:MM` evento, `* ` prioridade `★`, `! ` ideia), signifiers clicáveis (`★`/`!`), **subtarefas** com promover (`↖`) e tornar subtarefa (`↘`), agendamento `<` com **desfazer migração (`↩`)**, **🌙 Revisão Noturna**, **☀ Reflexão AM/PM + Humor do dia** (nova tabela `dailyReflections` sincronizada na nuvem), busca global (`🔍`), botão **`▶ Focar`** direto da tarefa e cabeçalho/composer minimalistas em 1 linha.
- **Módulo 📅 Calendário**:
  - **3 visualizações** (**Mês**, **Semana** com *timeblocking* e linha vermelha da hora atual, **Agenda** de 30 dias), **camadas ligáveis** (Eventos, Tarefas, Foco, Humor), **arraste nativo por ponteiro** compatível com WebView2 (reagenda dia, horário e faixa `Dia`), **eventos recorrentes** (Semanal/Mensal), botão **`↻` de sincronização Google Agenda** direto no topo, edição completa com início/fim e aba **Metas do mês** (*BuJo Monthly Log*).
- **Módulo ✎ Notas**:
  - Modo **`Ver` como padrão** ao navegar entre notas (e `Editar` ao criar nova), renderizador Markdown leve + barra de formatação (`H1`, `H2`, **B**, *I*, `</>`, `•`, `☑`, `[[Link]]`), **templates / coleções BuJo**, **links `[[Nota]]` + Backlinks**, botão **`→ Hoje`** nos checklists, **10 cores de papel** (5 escuros + 5 tons médios com alto contraste automático), prévia formatada nos cards da lista, lista recolhível (`◨`), fechar nota (`✕`), download `.md` corrigido e **exclusão inline instantânea** (sem travamento do `window.confirm`).
- **Módulo ☀ Hoje**:
  - Cockpit rápido do agora com saudação, barra única de progresso do dia (foco + hábitos + tarefas), intenção sincronizada com o Diário, card de **próximo compromisso / ao vivo**, puxar atrasadas em 1 clique, prioridades `★` com `▶ Focar`, hábitos em pílulas com cálculo real de frações/meta e filtro **`Só pendentes`**.
- **Módulo 📊 Gráficos**:
  - 3 abas (**Geral · Foco · Hábitos & Humor**), **mapa de calor de consistência**, qualidade do foco (`🎯/😐/😵`), turno mais produtivo, foco por dia da semana, cálculo real de hábitos com frações e sequência (`🔥`), humor do Diário com correlação e insights automáticos enriquecidos.

### Melhorado
- **Scrollbars finas (`6px`)** em todo o app e prevenção de barra de rolagem dupla em janelas com rolagem interna (`Calendário`, `Notas`, `YouTube`).

## 0.1.9 (2026-12-06)

### Novo
- **Módulo ▶ YouTube (player próprio e polimento completo)**:
  - **Player customizado (YouTube IFrame API)**: capa HD limpa antes do play (sem botões padrão do YouTube), controles próprios minimalistas com hover instantâneo (`~0,14s`) e proporção exata **16:9** ao redimensionar (sem barras pretas laterais).
  - **Configurações dentro do player (`⚙` e `CC`)**: velocidade (`0.25x`–`2x`), legendas + **tradução automática**, **Repetir**, **Aleatório** (em playlists), volume com porcentagem (`%`) e HUD temporário no topo, tela cheia e **Abrir no YouTube** no segundo exato (via navegador padrão).
  - **Fila de playlist (`📋`) e faixa `A seguir`**: lê automaticamente os vídeos de links de playlist do YouTube (incluindo o formato `lockupViewModel` + fallback RSS no comando Rust `youtube_playlist`), sincroniza com a faixa atual e permite pular para qualquer vídeo em 1 clique.
  - **Modo Compacto / Só Áudio (`🎧`)**: encolhe a janela automaticamente para o mini-player (com barra de progresso, volume, velocidade, repetir, aleatório e abrir no YouTube) sem interromper nem recarregar o som, e restaura o tamanho 16:9 ao voltar para **Vídeo (`📺`)**.
  - **Memória por categorias, vínculo com Tópicos e sincronização na nuvem**: organiza músicas/playlists por categoria (Lo-fi, Estudo, Energia, Podcast, Outros), sugere a playlist vinculada ao tópico filtrado e sincroniza a tabela `youtubeTracks` com o **Supabase** (e backup JSON).
  - **Atalhos de teclado** (`Espaço`/`K`, `←`/`→`, `J`/`L`, `↑`/`↓`, `M`, `C`, `F`, `Shift+N`/`Shift+P`) e **ícones SVG minimalistas** em todo o módulo.

## 0.1.8 (2026-12-02)

### Novo
- **Módulo ✔ Hábitos (padrão TickTick)**:
  - Duas visualizações alternáveis no menu pincel (`🖌` no hover): **Modo Lista** (card horizontal com nome + tag no topo, estatísticas e 7 bolinhas embaixo) e **Modo Grade** (cards lado a lado).
  - Faixa superior dos 7 dias com anéis circulares SVG de progresso e navegação entre semanas (`‹` / `Hoje` / `›`).
  - Seções retráteis por período (**Manhã, Tarde, Dia, Noite, Outros**) com botão `＋` por seção e seletor **Hábito ▾** (**Ativo / Arquivado**).
  - Painel lateral de detalhes: 6 cartões de estatísticas (com clique em **Sequência atual ↔ Melhor sequência**), calendário mensal interativo com os 4 estados do dia (vazio, parcial, concluído com ícone e futuro bloqueado), gráfico **Metas diárias** com suporte a frações, **Log de hábito** do mês e menu `⋯` com **Começar o foco**.
  - Três modos de objetivo: **Uma vez por dia**, **Quantidade atingida** (com suporte a frações/decimais `0,25`, `0,5`, `1/4`, `1/2`) e **Alcance um valor mínimo** (fecha o dia e mantém a sequência ao atingir o mínimo, podendo continuar registrando até a meta ideal).
  - Modal completo (renderizado sobre a tela inteira) com seletor de 3 abas (**Ícone, Emoji, Texto**), **Data de início** e **Lembretes** por horário com notificação do Windows.
  - Confirmação antes de zerar um dia já concluído.
- **Módulo ◆ Tópicos compacto**: cards em grade abaixo de Hábitos, paleta visual de bolinhas de cor (sincronizando a cor com os hábitos vinculados) e opção **`+ Novo tópico…`** direto em qualquer seletor do app.
- **Janela 📅 Calendário (visão mensal)**, **Memória de músicas no YouTube** (`★` padrão, `📌` favoritos), **Hoje interativo**, **Edição completa no Diário**, **Foco vinculado às tarefas + ☕ Pausa**, **Notas com `📌` e checklists clicáveis** e **Iniciar com o Windows (na bandeja)**.

### Melhorado
- **Encaixe exato na tela e scroll inteligente (`useSoftScroll`)**: cada janela tem altura máxima de 1 tela, a mesa só ativa scroll se você empilhar janelas além da tela e overflows mínimos imperceptíveis (`<= 18px`) não mostram barra de rolagem.
- **Botão `⋯ → ↺ Restaurar layout padrão`** (o app não sobrescreve mais o layout personalizado da aba Principal ao trocar de aba).
- **Abertura mais leve**: a janela de Gráficos carrega sob demanda (*code-splitting*).

## 0.1.7 (2026-11-26)

### Novo
- **Login único com o Google (Google Agenda + Nuvem Supabase)** em **⋯ → Conta Google (Agenda + Nuvem)**. Com 1 clique em **Entrar com o Google**, o usuário faz login no navegador e o app já conecta o **Google Agenda** e autentica automaticamente no **Supabase** (`signInWithIdToken` usando o `id_token` do Google), sem precisar criar senha nem configurar chaves.
- **Sincronização em mão dupla por item (PC ↔ Celular)**: sincroniza espaços de trabalho, tópicos, hábitos, registros de hábito, diário, notas e sessões de foco ao abrir, a cada 3 minutos, ao voltar para a janela / recuperar a internet e 2 s após qualquer alteração.
- **Integração com o Google Agenda via nuvem**: eventos criados ou editados no celular chegam ao PC pela nuvem e são sincronizados automaticamente com o Google Agenda.
- **Chaves do projeto embutidas (`.env`)**: suporte a `VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_SECRET`, `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (com seção recolhida para configuração em modo desenvolvedor).

## 0.1.6 (2026-11-26)

### Novo
- **Google Agenda em mão dupla** (**⋯ → Google Agenda**, no app desktop). Os eventos (`○`) do diário e os da sua agenda principal do Google ficam iguais nos dois lados: criar, mudar título/dia/horário ou excluir de um lado reflete no outro. Sincroniza ao abrir, a cada 5 minutos, ao voltar para a janela e 2 s depois de mexer num evento.
- **Horário nos eventos (`○`)**: início e fim opcionais no Diário (e início na anotação rápida `Ctrl+Alt+N`). Eventos aparecem no topo do dia ordenados por horário, ganham o selo `G` quando sincronizados e aparecem na seção **Agenda de hoje** da janela Hoje.
- **Edição no Diário**: clique duplo no texto de qualquer tarefa, evento ou nota para editar o texto (e o horário, nos eventos).
- **Credenciais seguras**: login OAuth com PKCE no navegador e autorização guardada no Gerenciador de Credenciais do Windows.

## 0.1.5 (2026-11-26)

### Novo
- **Ícone na bandeja do sistema** (perto do relógio). Clique: abre o app. Botão direito: Abrir, Anotação rápida, Iniciar/pausar foco e Sair. Passando o mouse, mostra o cronômetro de foco (ex.: "⏱ Foco: 12 min — Inglês").
- **Fechar (✕) agora manda o app para a bandeja** em vez de encerrar: o cronômetro e os atalhos continuam funcionando. Para sair de vez: botão direito no ícone → Sair.
- **Atalhos globais** (funcionam com o app escondido ou com outro programa na frente):
  - `Ctrl+Alt+B`: mostrar / esconder o app.
  - `Ctrl+Alt+N`: anotação rápida. Abre uma caixa, você escreve, Enter salva no diário de hoje e o app volta para onde estava (bandeja ou minimizado). Dá para escolher tarefa/evento/nota e o tópico.
  - `Ctrl+Alt+F`: iniciar / pausar o foco, com um bipe curto (agudo: começou; grave: pausou).
- A lista de atalhos fica em **⋯ → Atalhos globais**. Se outro programa já usar uma combinação, ela aparece em amarelo.
- **Uma instância só**: abrir o app de novo pelo menu Iniciar só traz de volta a janela que já está aberta (na bandeja).

### Corrigido
- O alarme do pomodoro não atrasa mais com o app escondido na bandeja.

## 0.1.4 (2026-11-25)

### Novo
- **Filtro global por tópico.** Escolha um tópico na barra de cima e todas as janelas mostram só ele: Hábitos, Diário (inclusive o aviso de tarefas atrasadas), Notas, sessões de Foco, Hoje e Gráficos. Também dá para ligar clicando na etiqueta de um tópico em qualquer janela ou no botão "Filtrar" da janela Tópicos.
- Com o filtro ligado, hábitos, tarefas, notas e sessões novas já nascem no tópico filtrado.
- O filtro continua ligado ao reabrir o app. Se o tópico for excluído, o filtro sai sozinho.

## 0.1.3 (2026-11-25)

### Mudou
- **O app não usa mais a barra de título do Windows.** A barra de cima do app faz esse papel: arraste pelas áreas vazias para mover, clique duplo para maximizar/restaurar, e os botões ─ □ ✕ ficam no canto direito. Redimensionar pelas bordas continua igual.

### Corrigido
- **Arrastar o app às vezes não funcionava.** Medido: depois de clicar dentro da página, o arraste pela barra do Windows falhava em 7 de 8 tentativas. Pela barra do app: 5 de 5, inclusive tirando do maximizado.

## 0.1.2 (2026-11-25)

### Corrigido
- **O app parava de responder a cliques** depois de arrastar a barra de título (ex.: tirar do maximizado). O app continuava rodando, mas nada funcionava. Causa: o Windows ficava "segurando" o mouse na janela principal porque o "soltou o botão" se perdia entre a janela e a página (WebView2). Agora o app percebe isso em meio segundo e solta o mouse sozinho.

## 0.1.1 (2026-11-25)

### Novo
- **Selo TESTE**: a versão de teste (`npm run desktop`) mostra uma faixa laranja e o selo TESTE no topo, e "TESTE" no título da janela, para não confundir com o app instalado.

### Corrigido
- **Janelas travavam ao arrastar no modo Livre.** Agora a janela vai para onde você soltar e as que estiverem no caminho descem só o necessário. Se você continuar arrastando, elas voltam ao lugar.
- **Redimensionar** em direção a uma janela vizinha também não trava mais: a vizinha desce.

### Melhorado
- Ao sair do maximizado, o app volta com **1280×800** (antes 1600×950, quase a tela toda). Assim a borda de baixo não some atrás da barra de tarefas e dá para redimensionar.

## 0.1.0 (2026-11-24)

### Novo
- **App desktop (Tauri)** com ícone próprio, janela maximizada e instalador para Windows.
- **Botão ▦ Organizar**: junta as janelas no topo, sem buracos nem sobreposições.

### Melhorado
- Abrir, arrastar e redimensionar ficaram mais rápidos (menos animação, conteúdo das janelas não é redesenhado à toa).
- O app abre já desenhado, sem piscar em branco.

### Corrigido
- Layout quebrado no modo Livre (buracos e janelas sobrepostas). Sobreposições antigas são corrigidas ao abrir.
- Duas alterações rápidas seguidas numa janela não se sobrescrevem mais.

## MVP (2026-11-24)

- Mesa com janelas arrastáveis e redimensionáveis em grade, vários espaços de trabalho em abas, modos Livre / Auto-encaixe e travar.
- Janelas: Foco (cronômetro/pomodoro), YouTube, Hábitos, Diário (bullet journal com migração de tarefas), Notas, Gráficos, Tópicos, Hoje.
- Tópicos ligam hábitos, tarefas, notas e sessões de foco.
- Backup: exportar e importar `.json`.
