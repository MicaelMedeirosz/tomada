# Tomada · Estúdio de anúncios

MVP local em Next.js e TypeScript para pequenos comerciantes. O briefing em PT-BR reúne negócio, oferta, público, canal, objetivo, tom e duração. O resultado contém cenas com indicação de imagem, fala e texto na tela, além de legenda e chamada para ação. É possível copiar tudo ou abrir as falas no teleprompter com rolagem, pausa, controle de velocidade e de tamanho de texto.

## Rodar localmente

Use Node.js 22.12 ou superior. No PowerShell, na pasta do projeto:

```powershell
npm.cmd ci
npm.cmd run dev
```

Abra [o estúdio local](http://127.0.0.1:3000). Preencha o **Briefing** ou clique em **Usar exemplo**. Ao gerar, o estúdio abre a etapa **Roteiro**. Depois de revisar, avance para o **Teleprompter**. Use-o como apoio para gravar e avance para **Vídeo** para importar sua gravação.

Se já tiver uma gravação, abra **Vídeo** diretamente na navegação.

## Editar vídeo localmente

Disponibilize `ffmpeg` e `ffprobe` no PATH do computador que roda o Tomada. A edição requer um FFmpeg com `libx264` e suporte à leitura de filtros de arquivo com `-/filter_complex`.

Selecione um MP4, MOV ou WebM de até 200 MB e 5 minutos. Após carregar, escolha **Natural**, **Dinâmico** ou **Sem cortes** e clique em **Confirmar e editar**. Natural e Dinâmico identificam pausas pelo áudio. Dinâmico usa um limiar menor de duração e reduz mais as pausas. Os três estilos ajustam o volume quando há áudio e geram MP4 vertical de 1080 × 1920, preservando o quadro com barras quando necessário.

Natural e Dinâmico usam o nome do negócio na abertura e a chamada para ação no fechamento. Dinâmico também adiciona zooms pontuais, marca alguns cortes com uma transição gráfica curta e realça números nas legendas. Para ativar legendas em português, baixe um [modelo multilíngue do Whisper](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-base-q5_1.bin) e configure `WHISPER_MODEL_PATH` no `.env.local`. O FFmpeg deve incluir os filtros `whisper` e `ass`. A transcrição usa o áudio da gravação e roda localmente. Se o modelo estiver indisponível, a edição aplica os demais efeitos.

O arquivo original do usuário é preservado. O servidor local edita em segundo plano e a página consulta o andamento. A prévia e a exportação usam o mesmo MP4 temporário. Importações e resultados ficam disponíveis por uma hora de inatividade e os arquivos expirados são limpos quando outro vídeo é importado.

Sem chave, a interface identifica o **Modo demo**. A geração usa modelos de texto locais e os tempos sugeridos para as cenas são estimativas. O briefing e o resultado ficam na memória da página durante a sessão.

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

## Próximas etapas

- **Supabase.** Adicionar autenticação e salvar briefings, revisões de roteiro e metadados do projeto por lojista. Configurar políticas por conta antes de compartilhar uma instância com vários usuários. Aplicar cotas à geração e manter as credenciais no servidor.
- **Meta, em paralelo.** Começar com exportação manual de vídeo e copy. Mapear permissões, revisão do app, contas de teste e limites da Marketing API. Especificar seleção de conta, prévia e confirmação explícita, além de acompanhar o status e evitar duplicidade em novas tentativas. A primeira validação via API deve usar ambiente de teste ou um fluxo com anúncios pausados, antes de ativação com gasto real.
