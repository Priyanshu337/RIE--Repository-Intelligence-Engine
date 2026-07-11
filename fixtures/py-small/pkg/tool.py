from .helper import BaseFormatter, build_report


class Formatter(BaseFormatter):
    def render(self):
        return build_report(self.head())
