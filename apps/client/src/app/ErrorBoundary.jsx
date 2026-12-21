import { Component } from 'react';
import { ErrorState } from '../shared/components/ErrorState.jsx';

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error, info) {
    // Keep details in console for developers; avoid exposing internals to users.
    console.error('Unhandled UI error:', error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false });
    if (typeof this.props.onReset === 'function') {
      this.props.onReset();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="container page-container">
          <ErrorState
            title="This page hit a problem"
            message="Something unexpected happened. Try again, and if the problem continues contact the team."
            onRetry={this.handleReset}
          />
        </div>
      );
    }

    return this.props.children;
  }
}
