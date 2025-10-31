/**
 * Trivia Q&A Application (TypeScript)
 *
 * A console-based trivia game that fetches questions from the Open Trivia Database API
 * and provides an interactive Q&A experience with comprehensive logging and error handling.
 *
 * Design principles: Observability, Reliability, Resilience, Accuracy, Agility
 */

import * as https from "https";
import * as readline from "readline";

// ============================================================================
// Configuration & Constants
// ============================================================================

const API_ENDPOINT = "https://opentdb.com/api.php?amount=10";
const REQUEST_TIMEOUT = 10000; // milliseconds
const MAX_RETRIES = 3;
const RETRY_DELAY = 1000; // milliseconds

// ============================================================================
// Logging Configuration
// ============================================================================

enum LogLevel {
  DEBUG = 0,
  INFO = 1,
  WARNING = 2,
  ERROR = 3,
}

class Logger {
  private level: LogLevel;
  private name: string;

  constructor(name: string, level: LogLevel = LogLevel.INFO) {
    this.name = name;
    this.level = level;
  }

  private formatMessage(logLevel: LogLevel, message: string): string {
    const timestamp = new Date().toISOString();
    const levelName = LogLevel[logLevel];
    return `${timestamp} - ${this.name} - ${levelName} - ${message}`;
  }

  debug(message: string): void {
    if (this.level <= LogLevel.DEBUG) {
      console.log(this.formatMessage(LogLevel.DEBUG, message));
    }
  }

  info(message: string): void {
    if (this.level <= LogLevel.INFO) {
      console.log(this.formatMessage(LogLevel.INFO, message));
    }
  }

  warning(message: string): void {
    if (this.level <= LogLevel.WARNING) {
      console.log(this.formatMessage(LogLevel.WARNING, message));
    }
  }

  error(message: string, error?: Error): void {
    if (this.level <= LogLevel.ERROR) {
      const errorMessage = error ? `${message}\n${error.stack}` : message;
      console.error(this.formatMessage(LogLevel.ERROR, errorMessage));
    }
  }
}

const logger = new Logger("trivia_app", LogLevel.INFO);

// ============================================================================
// Domain Models
// ============================================================================

enum ResponseCode {
  SUCCESS = 0,
  NO_RESULTS = 1,
  INVALID_PARAMETER = 2,
  TOKEN_NOT_FOUND = 3,
  TOKEN_EMPTY = 4,
}

interface TriviaQuestion {
  category: string;
  difficulty: string;
  question: string;
  correct_answer: string;
  incorrect_answers: string[];
}

interface TriviaResponseData {
  response_code: number;
  results: TriviaQuestion[];
}

class Question {
  private category: string;
  private difficulty: string;
  private question: string;
  private correctAnswer: string;
  private incorrectAnswers: string[];

  constructor(data: TriviaQuestion) {
    this.category = this.decodeHtmlEntities(data.category);
    this.difficulty = data.difficulty;
    this.question = this.decodeHtmlEntities(data.question);
    this.correctAnswer = this.decodeHtmlEntities(data.correct_answer);
    this.incorrectAnswers = data.incorrect_answers.map((ans) =>
      this.decodeHtmlEntities(ans)
    );
  }

  private decodeHtmlEntities(text: string): string {
    const htmlEntities: Record<string, string> = {
      "&amp;": "&",
      "&lt;": "<",
      "&gt;": ">",
      "&quot;": '"',
      "&#039;": "'",
      "&apos;": "'",
    };

    return text.replace(/&[a-zA-Z]+;/g, (entity) => htmlEntities[entity] || entity);
  }

  getCategory(): string {
    return this.category;
  }

  getDifficulty(): string {
    return this.difficulty;
  }

  getQuestion(): string {
    return this.question;
  }

  getCorrectAnswer(): string {
    return this.correctAnswer;
  }

  getAllAnswers(): string[] {
    const answers = [...this.incorrectAnswers, this.correctAnswer];
    return this.shuffle(answers);
  }

  private shuffle<T>(array: T[]): T[] {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }
}

class TriviaResponse {
  private responseCode: ResponseCode;
  private results: Question[];

  constructor(data: TriviaResponseData) {
    this.responseCode = data.response_code;
    this.results = data.results.map((item) => new Question(item));
  }

  getResponseCode(): ResponseCode {
    return this.responseCode;
  }

  getResults(): Question[] {
    return this.results;
  }

  static fromJson(data: TriviaResponseData): TriviaResponse {
    try {
      const responseCode = data.response_code;

      if (responseCode !== ResponseCode.SUCCESS) {
        throw new Error(`API returned error code: ${responseCode}`);
      }

      if (!Array.isArray(data.results)) {
        throw new Error("Results is not an array");
      }

      return new TriviaResponse(data);
    } catch (error) {
      logger.error(
        "Failed to parse API response",
        error instanceof Error ? error : new Error(String(error))
      );
      throw new Error(`Invalid response format: ${error}`);
    }
  }
}

// ============================================================================
// API Client (Resilience & Reliability)
// ============================================================================

class TriviaAPIClient {
  private endpoint: string;
  private timeout: number;

  constructor(
    endpoint: string = API_ENDPOINT,
    timeout: number = REQUEST_TIMEOUT
  ) {
    this.endpoint = endpoint;
    this.timeout = timeout;
  }

  async fetchQuestions(): Promise<TriviaResponse | null> {
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        logger.info(
          `Fetching questions from API (attempt ${attempt}/${MAX_RETRIES})`
        );

        const data = await this.makeRequest();
        const triviaResponse = TriviaResponse.fromJson(data);

        logger.info(`Successfully fetched ${triviaResponse.getResults().length} questions`);
        return triviaResponse;
      } catch (error) {
        logger.warning(
          `Request failed on attempt ${attempt}: ${error instanceof Error ? error.message : String(error)}`
        );

        if (attempt < MAX_RETRIES) {
          await this.sleep(RETRY_DELAY);
        }
      }
    }

    logger.error(`Failed to fetch questions after ${MAX_RETRIES} attempts`);
    return null;
  }

  private makeRequest(): Promise<TriviaResponseData> {
    return new Promise((resolve, reject) => {
      const request = https.get(this.endpoint, { timeout: this.timeout }, (res) => {
        let data = "";

        res.on("data", (chunk) => {
          data += chunk;
        });

        res.on("end", () => {
          if (res.statusCode !== 200) {
            reject(new Error(`HTTP ${res.statusCode}`));
            return;
          }

          try {
            const jsonData = JSON.parse(data) as TriviaResponseData;
            resolve(jsonData);
          } catch (error) {
            reject(new Error("Failed to parse JSON response"));
          }
        });
      });

      request.on("error", (error) => {
        reject(new Error(`Connection error: ${error.message}`));
      });

      request.on("timeout", () => {
        request.destroy();
        reject(new Error("Request timeout"));
      });
    });
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

// ============================================================================
// Trivia Game (Accuracy & Agility)
// ============================================================================

interface AnswerRecord {
  question: string;
  selected: string;
  correct: string;
  isCorrect: boolean;
}

class TriviaGame {
  private questions: Question[];
  private currentQuestionIndex: number = 0;
  private score: number = 0;
  private answersGiven: AnswerRecord[] = [];

  constructor(questions: Question[]) {
    this.questions = questions;
  }

  getCurrentQuestion(): Question | null {
    if (this.currentQuestionIndex < this.questions.length) {
      return this.questions[this.currentQuestionIndex];
    }
    return null;
  }

  submitAnswer(selectedAnswer: string): boolean {
    const question = this.getCurrentQuestion();
    if (!question) {
      return false;
    }

    const isCorrect = selectedAnswer === question.getCorrectAnswer();

    this.answersGiven.push({
      question: question.getQuestion(),
      selected: selectedAnswer,
      correct: question.getCorrectAnswer(),
      isCorrect,
    });

    if (isCorrect) {
      this.score++;
      logger.debug(`Correct answer. Score: ${this.score}/${this.answersGiven.length}`);
    } else {
      logger.debug(`Incorrect answer. Correct was: ${question.getCorrectAnswer()}`);
    }

    this.currentQuestionIndex++;
    return isCorrect;
  }

  isGameOver(): boolean {
    return this.currentQuestionIndex >= this.questions.length;
  }

  getScore(): number {
    return this.score;
  }

  getQuestionCount(): number {
    return this.questions.length;
  }

  getScorePercentage(): number {
    if (this.answersGiven.length === 0) {
      return 0;
    }
    return (this.score / this.answersGiven.length) * 100;
  }

  getAnswersGiven(): AnswerRecord[] {
    return this.answersGiven;
  }
}

// ============================================================================
// Console UI
// ============================================================================

class ConsoleUI {
  private rl: readline.Interface;

  constructor() {
    this.rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
  }

  printHeader(text: string): void {
    console.log("\n" + "=".repeat(80));
    console.log(` ${text}`);
    console.log("=".repeat(80));
  }

  printQuestion(
    question: Question,
    questionNumber: number,
    total: number
  ): void {
    console.log(`\n[Question ${questionNumber}/${total}]`);
    console.log(`Category: ${question.getCategory()}`);
    console.log(`Difficulty: ${question.getDifficulty().toUpperCase()}`);
    console.log(`\n${question.getQuestion()}\n`);
  }

  printOptions(options: string[]): void {
    options.forEach((option, index) => {
      console.log(`  ${index + 1}. ${option}`);
    });
  }

  async getUserSelection(numOptions: number): Promise<number> {
    return new Promise((resolve) => {
      const askForInput = (): void => {
        this.rl.question(
          `\nYour answer (1-${numOptions}): `,
          (input: string) => {
            const selection = parseInt(input.trim(), 10);

            if (isNaN(selection) || selection < 1 || selection > numOptions) {
              console.log(
                `Please enter a number between 1 and ${numOptions}`
              );
              askForInput();
              return;
            }

            resolve(selection);
          }
        );
      };

      askForInput();
    });
  }

  printAnswerFeedback(isCorrect: boolean, correctAnswer: string): void {
    if (isCorrect) {
      console.log("\n✓ CORRECT!");
    } else {
      console.log(`\n✗ INCORRECT. The correct answer was: ${correctAnswer}`);
    }
  }

  printFinalScore(game: TriviaGame): void {
    this.printHeader("GAME OVER - FINAL RESULTS");

    console.log(
      `\nTotal Score: ${game.getScore()}/${game.getQuestionCount()}`
    );
    console.log(`Percentage: ${game.getScorePercentage().toFixed(1)}%`);
    console.log("\n" + "-".repeat(80));
    console.log("Question Summary:\n");

    game.getAnswersGiven().forEach((answer, index) => {
      const status = answer.isCorrect ? "✓" : "✗";
      console.log(`${index + 1}. ${status} ${answer.question}`);
      console.log(`   Your answer: ${answer.selected}`);
      if (!answer.isCorrect) {
        console.log(`   Correct answer: ${answer.correct}`);
      }
      console.log();
    });
  }

  async promptContinue(): Promise<void> {
    return new Promise((resolve) => {
      this.rl.question("\nPress Enter to continue to the next question...", () => {
        resolve();
      });
    });
  }

  close(): void {
    this.rl.close();
  }
}

// ============================================================================
// Main Application
// ============================================================================

async function main(): Promise<void> {
  logger.info("Starting Trivia Q&A Application");

  const ui = new ConsoleUI();

  try {
    ui.printHeader("TRIVIA Q&A - OPEN TRIVIA DATABASE");
    console.log(
      "\nFetching trivia questions from the Open Trivia Database..."
    );

    // Fetch questions from API
    const client = new TriviaAPIClient();
    const triviaResponse = await client.fetchQuestions();

    if (
      !triviaResponse ||
      triviaResponse.getResults().length === 0
    ) {
      console.log(
        "\n✗ Failed to fetch trivia questions. Please check your connection and try again."
      );
      logger.error("Application terminated due to API fetch failure");
      ui.close();
      return;
    }

    // Initialize game
    const game = new TriviaGame(triviaResponse.getResults());

    // Run game loop
    while (!game.isGameOver()) {
      const question = game.getCurrentQuestion();
      if (!question) {
        break;
      }

      const questionNumber = game.getAnswersGiven().length + 1;
      const totalQuestions = game.getQuestionCount();

      ui.printQuestion(question, questionNumber, totalQuestions);

      const options = question.getAllAnswers();
      ui.printOptions(options);

      // Get user's answer
      const selectionIndex = (await ui.getUserSelection(options.length)) - 1;
      const selectedAnswer = options[selectionIndex];

      // Check answer and provide feedback
      const isCorrect = game.submitAnswer(selectedAnswer);
      ui.printAnswerFeedback(isCorrect, question.getCorrectAnswer());

      // Pause before next question
      if (!game.isGameOver()) {
        await ui.promptContinue();
      }
    }

    // Display final results
    ui.printFinalScore(game);
    logger.info(
      `Game completed. Final score: ${game.getScore()}/${game.getQuestionCount()}`
    );
  } catch (error) {
    logger.error(
      "Unexpected error during game",
      error instanceof Error ? error : new Error(String(error))
    );
    console.log(
      `\n✗ An unexpected error occurred: ${error instanceof Error ? error.message : String(error)}`
    );
  } finally {
    ui.close();
  }
}

// Run the application
main();
