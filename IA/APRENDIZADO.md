# Aprendizado: trabalhando com IA neste projeto

Anotações práticas do que funciona (e do que deu errado) ao construir o Bullet Point com ajuda de IA (Claude Code). Atualize sempre que aprender algo novo.

## Como pedir

- **Descreva o sintoma, não a solução.** "A janela trava quando arrasto" é melhor do que "aumenta a animação". A IA investiga a causa; se você já pede a solução, ela pode consertar a coisa errada.
- **Diga onde e como acontece.** Qual janela, qual modo (Livre / Auto), app instalado ou modo dev. Isso corta muito tempo de investigação.
- **Um assunto por vez.** Pedidos misturados funcionam, mas é mais fácil revisar e voltar atrás quando cada mudança vira um commit separado.
- **Peça explicação quando quiser aprender.** "Explica por que travava" rende uma resposta sobre a causa, não só o código pronto.

## Como conferir o que a IA fez

- **Teste no app de verdade.** A IA consegue checar tipos (`tsc`) e simular a lógica, mas não sente o arraste com o mouse. Ela vai dizer o que testou e o que não testou: leia essa parte.
- **Use o modo ao vivo** (`npm run desktop`): cada arquivo salvo aparece no app em menos de um segundo. Gere o instalador só quando quiser levar a versão para o uso diário.
- **Olhe o diff antes do commit** (aba "Source Control" do VS Code). Se não entender uma parte, pergunte.

## Lições deste projeto

| Data | O que aconteceu | Lição |
|---|---|---|
| 2026-11-24 | Build do Tauri falhou duas vezes com "link: extra operand". | No Windows, compilar sempre pelo **PowerShell**, nunca pelo Git Bash (o `link` do Git Bash esconde o `link.exe` da Microsoft). |
| 2026-11-24 | Para corrigir buracos no modo Livre, a IA passou a recusar qualquer posição que encostasse em outra janela. | Uma correção pode criar outro problema: as janelas passaram a travar ao arrastar. Teste o comportamento principal depois de cada correção, não só o bug que foi corrigido. |
| 2026-11-25 | Corrigido o travamento: as janelas no caminho descem e voltam ao lugar se você continuar arrastando. | Quando uma biblioteca não faz exatamente o que você quer, dá para trocar só uma peça dela (aqui, o "compactor" da grade) em vez de reescrever tudo. |
| 2026-11-25 | `npm run desktop` falhou com "Port 5173 is already in use". | Um servidor `vite` antigo tinha ficado aberto de outra sessão. Verifique processos esquecidos antes de achar que o código quebrou. |
| 2026-11-25 | Com o app de teste e o instalado abertos ao mesmo tempo, era fácil confundir os dois. | A versão de teste ganhou o selo laranja **TESTE** no topo e no título da janela. Sem o selo = app instalado. |
| 2026-11-25 | App congelava ao sair do maximizado e redimensionar, mas sumiu sozinho durante a investigação. A medição (posição da janela a cada 40 ms + travadas dentro da página) não registrou nenhuma travada. | Antes de mexer no código, **medir**. Um problema que some sozinho pode ser intermitente, não resolvido: aqui era um bug real do app (ver linha seguinte). |
| 2026-11-25 | O travamento voltou e, medindo com o app travado, apareceu a causa: o mouse ficava preso na janela principal com o botão solto (o app não estava lento, só não recebia cliques). | Descrever **o que se vê** ("não responde a clique" × "fica lento") ajuda a achar a causa. E medir **no momento** do problema, sem fechar o app. |
| 2026-11-25 | "Às vezes funciona, às vezes não": um teste com e sem clique na página antes de arrastar mostrou o padrão (falha quase sempre depois de clicar na página). A primeira correção (soltar o mouse preso) só tratava o sintoma. | Para bug intermitente, procure **o que muda entre as vezes que funciona e as que falham** e teste cada hipótese em repetição (5 de 5, 0 de 5). Corrigir o sintoma ajuda, mas não encerra o problema. |
| 2026-11-25 | Modo dev e app instalado mostravam dados diferentes. | Cada um tem seu próprio banco local. Para testar com dados reais: **⋯ → Exportar** no instalado, **Importar** no dev. |
| 2026-11-26 | Ao testar a bandeja por script, o atalho de mostrar o app tirava a janela do maximizado. Causa: a função "desminimizar" do Tauri, chamada numa janela que não estava minimizada, faz o Windows "restaurar" o tamanho. | Testar o caminho **feliz e o estado de partida** (maximizado, minimizado, na bandeja). Chamar só o que é preciso: desminimizar só quando está minimizada. |
| 2026-11-26 | `npm run desktop` falhou com `WebView2 error: 0x800700AA ("Recurso solicitado em uso")` quando o app instalado já estava aberto. Causa: `tauri.dev.conf.json` não tinha um `identifier` próprio (`com.darlyson.bulletpoint.dev`), fazendo os dois `.exe` disputarem a mesma pasta `EBWebView`. | Separar o `identifier` no `tauri.dev.conf.json` permite manter o app instalado e a versão de teste abertos ao mesmo tempo sem conflito. |
| 2026-11-26 | Uma tela de login cheia de chaves técnicas (`Client ID`, `Anon Key`, `SQL`) afasta o usuário final. | Para o usuário final, o login precisa ser **1 botão ("Continuar com o Google")** que abre o navegador padrão, autentica e volta para o app já conectado. |
| 2026-12-01 | Modal `position: fixed` aberto de dentro de uma janela da grade ficava cortado dentro dela. Causa: `.win` usa `contain: layout paint` e `react-grid-layout` usa `transform`, que criam um novo bloco de contenção para `fixed`. | Modais abertos por módulos internos devem ser renderizados via `createPortal(..., document.body)` para abrir sempre sobre a tela inteira. |
| 2026-12-02 | Cliques rápidos nas bolinhas de check-in abriam o modal de edição do card; e ícones com `position: relative` sobrepunham o dropdown `.menu`. | Evitar `onDoubleClick` no container pai de botões interativos (ou bloquear propagação de `dblclick`) e sempre definir `z-index` explícito em menus suspensos. |

## Arquivos desta pasta

- `APRENDIZADO.md`: este arquivo.
- `VERSOES.md`: o que mudou em cada versão.
- `PROXIMOS_PASSOS.md`: o que fazer em seguida, em ordem.

Dica: peça à IA para atualizar esses três arquivos ao final de cada sessão de trabalho.
