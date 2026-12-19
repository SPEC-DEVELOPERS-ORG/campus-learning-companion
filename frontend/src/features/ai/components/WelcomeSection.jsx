import { BookOpenIcon, CodeIcon, LightbulbIcon, SparkleIcon, TargetIcon } from './Icons.jsx';
import { SuggestedQuestionCard } from './SuggestedQuestionCard.jsx';

const SUGGESTIONS = [
  {
    title: 'Understand Concepts',
    description: 'Break down a tricky topic into clear, simple steps.',
    question: 'Explain a difficult concept in simple terms.',
    Icon: BookOpenIcon,
  },
  {
    title: 'Explore Ideas',
    description: 'Discover new subjects and interesting topics.',
    question: 'What are some interesting discoveries in science?',
    Icon: LightbulbIcon,
  },
  {
    title: 'Solve Problems',
    description: 'Work through challenges step by step.',
    question: 'Help me solve a problem step by step.',
    Icon: TargetIcon,
  },
  {
    title: 'Build Skills',
    description: 'Develop abilities and grow your knowledge.',
    question: 'How can I improve my critical thinking skills?',
    Icon: CodeIcon,
  },
];

export function WelcomeSection({ onSelectQuestion }) {
  return (
    <section className="ai-welcome" aria-labelledby="ai-welcome-heading">
      <div className="ai-welcome__mark" aria-hidden="true">
        <SparkleIcon className="ai-welcome__mark-icon" />
      </div>
      <h1 id="ai-welcome-heading" className="ai-welcome__title">
        Hello! What would you like to learn today?
      </h1>
      <p className="ai-welcome__description">
        I'm Nexora, your learning companion. I can help you understand difficult concepts, explore
        new subjects, solve problems, and build your knowledge step by step.
      </p>

      <div className="ai-suggestions" aria-label="Suggested questions">
        {SUGGESTIONS.map(({ title, description, question, Icon }) => (
          <SuggestedQuestionCard
            key={title}
            icon={<Icon />}
            title={title}
            description={description}
            question={question}
            onSelect={onSelectQuestion}
          />
        ))}
      </div>
    </section>
  );
}
