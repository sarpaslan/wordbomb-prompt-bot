import {
  AttachmentBuilder,
  Client,
  EmbedBuilder,
  escapeMarkdown,
  Events,
  GatewayIntentBits,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Message,
  type SendableChannels,
} from "discord.js";
import { DictionaryApi } from "./src/api.js";
import { PromptGame, type Card, type Score, type Table } from "./src/game.js";
import { ALL_PHASES, LANGUAGES, MULTI, phaseById, playable } from "./src/phases.js";

const IMAGE_FILE = "plate.jpg";

const token = process.env.DISCORD_TOKEN;
const apiKey = process.env.WORDBOMB_API_KEY;
if (!token || !apiKey) {
  console.error("[prompt-bot] Put DISCORD_TOKEN and WORDBOMB_API_KEY in .env, see the README");
  process.exit(1);
}

const api = new DictionaryApi(apiKey);
const notIn = new Map((await api.scenarios()).map((scenario) => [scenario.name, scenario.notIn ?? []]));
const games = new Map<string, PromptGame>();
const scores = new Map<string, Map<string, Score>>();

const commands = [
  new SlashCommandBuilder()
    .setName("prompt")
    .setDescription("Start a prompt game in this channel, or stop the one running")
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) =>
      option
        .setName("language")
        .setDescription("Language to play in")
        .addChoices({ name: "Multi Language", value: MULTI }, ...Object.entries(LANGUAGES).map(([value, name]) => ({ name, value }))),
    )
    .addStringOption((option) =>
      option
        .setName("mode")
        .setDescription("Play only this mode, leave empty to rotate")
        .addChoices(...ALL_PHASES.map((phase) => ({ name: phase.name, value: phase.id }))),
    ),
  new SlashCommandBuilder().setName("leaderboard").setDescription("Prompt game points in this server").setContexts(InteractionContextType.Guild),
];

function scoresOf(guildId: string): Map<string, Score> {
  let guild = scores.get(guildId);
  if (!guild) {
    guild = new Map();
    scores.set(guildId, guild);
  }
  return guild;
}

async function plateFile(url: string): Promise<AttachmentBuilder | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return new AttachmentBuilder(Buffer.from(await response.arrayBuffer()), { name: IMAGE_FILE });
  } catch (error) {
    console.error("[prompt-bot] plate image failed:", url, error);
    return null;
  }
}

async function render(card: Card) {
  let text = card.text;
  if (card.lastSolve) text += `\n-# ${escapeMarkdown(card.lastSolve.name)}, ${card.lastSolve.word} +${card.lastSolve.points}`;
  const embed = new EmbedBuilder()
    .setColor(card.phase.color)
    .setAuthor({ name: card.phase.name })
    .setThumbnail(card.thumbnail)
    .setDescription(text.trim() || null)
    .setFooter({ text: card.footer });
  const plate = card.image ? await plateFile(card.image) : null;
  if (plate) embed.setImage(`attachment://${IMAGE_FILE}`);
  else if (card.image) embed.setImage(card.image);
  return { embeds: [embed], files: plate ? [plate] : [] };
}

function channelTable(channel: SendableChannels, interaction: ChatInputCommandInteraction): Table {
  let first: ChatInputCommandInteraction | null = interaction;
  return {
    async post(card) {
      try {
        const payload = await render(card);
        if (first) {
          const reply = first;
          first = null;
          await reply.editReply(payload);
        } else {
          await channel.send(payload);
        }
        return true;
      } catch (error) {
        console.error("[prompt-bot] post failed:", error);
        return false;
      }
    },
  };
}

function canPlay(interaction: ChatInputCommandInteraction): boolean {
  const channel = interaction.channel;
  const me = interaction.guild?.members.me;
  if (!channel || channel.isDMBased() || !me) return true;
  return (
    channel
      .permissionsFor(me)
      ?.has([
        PermissionFlagsBits.ViewChannel,
        channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AddReactions,
      ]) ?? false
  );
}

async function deny(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
}

async function startOrStop(interaction: ChatInputCommandInteraction): Promise<void> {
  const channel = interaction.channel;
  const channelId = interaction.channelId;
  if (!interaction.guildId || !channel || channel.isDMBased() || !channel.isSendable()) {
    await deny(interaction, "Start it in a server channel.");
    return;
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await deny(interaction, "Only admins can do that.");
    return;
  }
  const running = games.get(channelId);
  if (running) {
    running.stop();
    await interaction.reply("Game stopped, /prompt starts a new one.").catch(() => {});
    return;
  }
  const language = interaction.options.getString("language") ?? MULTI;
  const mode = phaseById(interaction.options.getString("mode") ?? "") ?? null;
  if (mode && !playable(mode, language, notIn)) {
    await deny(interaction, "That mode doesn't work in that language.");
    return;
  }
  if (!canPlay(interaction)) {
    await deny(interaction, "I need to send embeds and files, read and react in this channel.");
    return;
  }
  await interaction.deferReply();
  const game = new PromptGame(channelTable(channel, interaction), api, {
    language,
    mode,
    notIn,
    scores: scoresOf(interaction.guildId),
    onClosed: () => {
      if (games.get(channelId) === game) games.delete(channelId);
    },
  });
  games.set(channelId, game);
  game.start();
}

async function leaderboard(interaction: ChatInputCommandInteraction): Promise<void> {
  const top = [...(scores.get(interaction.guildId ?? "")?.values() ?? [])].sort((a, b) => b.points - a.points).slice(0, 10);
  if (top.length === 0) {
    await deny(interaction, "No scores here yet, start one with /prompt.");
    return;
  }
  const embed = new EmbedBuilder()
    .setTitle("Prompt game")
    .setDescription(top.map((score, i) => `${i + 1}. ${escapeMarkdown(score.name)}  ${score.points}`).join("\n"));
  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

function onMessage(message: Message): void {
  if (message.author.bot || message.webhookId) return;
  const game = games.get(message.channelId);
  if (!game) return;
  void game.guess({
    userId: message.author.id,
    name: message.member?.displayName ?? message.author.displayName,
    text: message.content,
    react: (emoji) => void message.react(emoji).catch(() => {}),
  });
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] });

client.once(Events.ClientReady, async (ready) => {
  await ready.application.commands.set(commands.map((command) => command.toJSON()));
  console.log(`[prompt-bot] ${ready.user.tag} is ready, run /prompt in a channel`);
});

client.on(Events.InteractionCreate, (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const run = interaction.commandName === "prompt" ? startOrStop : interaction.commandName === "leaderboard" ? leaderboard : null;
  run?.(interaction).catch((error) => console.error("[prompt-bot] command failed:", error));
});

client.on(Events.MessageCreate, onMessage);

await client.login(token);
