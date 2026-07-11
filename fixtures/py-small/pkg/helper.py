def build_report(data):
    return format_row(data)


def format_row(row):
    return f"| {row} |"


class BaseFormatter:
    def head(self):
        return "head"
