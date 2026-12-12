# Tomada · Estúdio de anúncios

MVP local em Next.js e TypeScript para pequenos comerciantes. O briefing em PT-BR reúne negócio, oferta, público, canal, objetivo, tom e duração. O resultado contém cenas com indicação de imagem, fala e texto na tela, além de legenda e chamada para ação. É possível copiar tudo ou abrir as falas no teleprompter com rolagem, pausa, controle de velocidade e de tamanho de texto.

## Rodar localmente

Use Node.js 22.13 ou superior. No PowerShell, na pasta do projeto:

```powershell
npm.cmd ci
npm.cmd run dev
```

Abra [o estúdio local](http://127.0.0.1:3000). Crie uma conta com e-mail e senha ou entre na sua conta local. O dashboard mostra seus criativos iniciados; clique em **Novo criativo** para começar. Preencha o **Briefing** ou clique em **Usar exemplo**. Ao gerar, o estúdio abre a etapa **Roteiro**. Depois de revisar, avance para o **Teleprompter**. Use-o como apoio para gravar e avance para **Vídeo** para importar sua gravação.

Se já tiver uma gravação, abra **Vídeo** diretamente na navegação.

## Editar vídeo localmente

Disponibilize `ffmpeg` e `ffprobe` no PATH do computador que roda o Tomada. A edição requer um FFmpeg com `libx264` e suporte à leitura de filtros de arquivo com `-/filter_complex`.

Selecione um MP4, MOV ou WebM de até 200 MB e 5 minutos. Após carregar, escolha **Natural**, **Dinâmico** ou **Sem cortes**. Os dois primeiros estilos identificam pausas após uma limpeza leve do sinal, preservam pequenas margens de fala e aplicam microfades nos trechos cortados. O Dinâmico usa pausas mais curtas e inclui zooms pontuais, pequenos efeitos sonoros e tratamento de cor. A voz recebe redução de ruído, equalização, compressão e normalização de volume.

As edições geram MP4 vertical de 1080 × 1920. Natural e Dinâmico preenchem áreas vazias com o fundo desfocado da própria gravação. Os cards de abertura, destaques e CTA usam os textos do roteiro ou os campos editáveis na etapa Vídeo. Os gráficos são desenhados localmente em Canvas e integrados ao MP4 pelo FFmpeg.

As legendas em português são geradas automaticamente, sem chave de API, pelo Whisper Small em execução local. Na primeira vez, o modelo é baixado para `.cache/whisper/`; o áudio permanece no computador. Os destaques e a chamada para ação são extraídos da fala se nenhum texto do roteiro for fornecido. No estilo Dinâmico, as palavras em destaque são sincronizadas com o áudio. Uma instalação existente do filtro `whisper` do FFmpeg pode ser usada opcionalmente via `WHISPER_MODEL_PATH`.

Com a NVIDIA configurada, a opção **Direção com IA** no estilo Dinâmico usa os textos dos cards, a transcrição disponível e os tempos dos cortes para definir a posição dos cards e zooms na linha do tempo. Os textos e tempos retornados passam por validação antes da renderização. Se a API falhar, a edição usa o plano local. O arquivo audiovisual permanece no computador.

O arquivo original do usuário é preservado. O servidor local edita em segundo plano e a página consulta o andamento. A prévia e a exportação usam o mesmo MP4 temporário. Importações e resultados dos criativos ficam salvos no disco local em `.data/videos/`.

Sem chave, a interface identifica o **Modo demo**. A geração usa modelos de texto locais e os tempos sugeridos para as cenas são estimativas. O briefing, o roteiro, a etapa e o vídeo de cada criativo são salvos automaticamente no computador.

## Ajustar a timeline

Após terminar a edição, clique em **Ajustar edição** para abrir a timeline. Selecione um card ou uma legenda na faixa correspondente e altere seu texto, cores, tamanho, posição ou tempo de entrada e saída. Também é possível arrastar elementos diretamente na prévia e mover ou redimensionar os blocos na timeline. O controle de zoom permite navegar em vídeos mais longos.

Os ajustes são salvos no projeto automaticamente. Clique em **Renderizar vídeo** para gerar uma nova versão do MP4 com as alterações e os efeitos sonoros sincronizados. A gravação e a versão anterior são preservadas, e os cortes e zooms da edição automática permanecem na timeline. O áudio da prévia interativa inclui a voz tratada; os efeitos sonoros completos são aplicados na nova renderização.

## Ativar a NVIDIA

1. Execute `Copy-Item .env.example .env.local`.
2. Preencha `NVIDIA_API_KEY` no arquivo `.env.local` com sua chave. Escolha `NVIDIA_MODEL` entre os modelos de chat disponíveis para a sua conta. O padrão é `nvidia/nemotron-3.5-bolt-e4b`.
3. Reinicie o servidor e gere um roteiro. A interface indica o modo NVIDIA. Se a API falhar ou o roteiro não passar na validação, a interface exibe o erro e permite tentar novamente.

A rota `POST /api/roteiro` valida o briefing, envia apenas esses dados ao endpoint Chat Completions da NVIDIA e valida o JSON retornado, incluindo a duração total. A chave é lida apenas no servidor. [Documentação da NVIDIA NIM](https://docs.api.nvidia.com/nim/reference/llm-apis)

## Verificação

```powershell
npm.cmd test
npm.cmd run build
```

Os testes cobrem campos inválidos, geração demo nas três durações, contrato da rota e seleção de modelo e validação de resposta com a NVIDIA simulada. Eles rodam sem credenciais.

## Persistência local

As contas são armazenadas no SQLite local (`.data/auth.sqlite`) com senhas derivadas por scrypt e sessões por cookie HTTP-only. Os projetos e vídeos ficam em pastas por conta, e uma cópia dos metadados é mantida no navegador para evitar perda em caso de falha temporária de conexão. O primeiro cadastro recupera os projetos criados antes do login. A confirmação de e-mail, recuperação de senha por e-mail e autenticação remota serão integradas com o Supabase.

## Próximas etapas

- **Supabase.** Adicionar autenticação e salvar briefings, revisões de roteiro e metadados do projeto por lojista. Configurar políticas por conta antes de compartilhar uma instância com vários usuários. Aplicar cotas à geração e manter as credenciais no servidor.
- **Meta, em paralelo.** Começar com exportação manual de vídeo e copy. Mapear permissões, revisão do app, contas de teste e limites da Marketing API. Especificar seleção de conta, prévia e confirmação explícita, além de acompanhar o status e evitar duplicidade em novas tentativas. A primeira validação via API deve usar ambiente de teste ou um fluxo com anúncios pausados, antes de ativação com gasto real.
