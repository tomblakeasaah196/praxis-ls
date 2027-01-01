/**
 * A page gone back to stands where it was left; any other page opens at its top.
 *
 * The first child of `<main>`, before the page, so this runs before the page's
 * own effects: a page that goes to one field or one line on arrival (`?field=`,
 * an article's step) still has the last word.
 *
 * A class, for `getSnapshotBeforeUpdate`: the one moment when the router is
 * already on the next page and the one being left is still on the screen.
 */
import * as React from "react";
import { useLocation } from "react-router-dom";
import { standHere } from "@/lib/back-guard";
import { goesBack, holdPlace, placeLeft, rememberPlace, type Place } from "@/lib/page-place";

const pageBox = () => document.getElementById("main-content");
const listBox = (page: HTMLElement) => page.querySelector<HTMLElement>("[data-keep-place]");
const pathOf = (url: string) => url.split("?")[0];

/** `step` is React Router's `location.key`. */
type Props = { step: string; url: string; back: boolean };

class Keeper extends React.Component<Props> {
  private here: Place | null = null;
  /** Set while the page is being put back: where it stands meanwhile is not where anybody left it. */
  private release: (() => void) | null = null;
  /** They went on before the rows were there. */
  private unseen = false;

  componentDidMount() {
    this.arrive(false);
  }
  getSnapshotBeforeUpdate(was: Props) {
    if (was.step !== this.props.step) this.leave();
    return null;
  }
  componentDidUpdate(was: Props) {
    // A tab, a filter or a sheet is the same page: it stays where it is.
    if (was.step !== this.props.step) this.arrive(pathOf(was.url) === pathOf(this.props.url));
  }
  componentWillUnmount() {
    this.leave();
    this.release?.();
  }

  private leave() {
    const page = pageBox();
    if (!page || !this.here || this.release || (this.unseen && page.scrollTop === 0)) return;
    this.here.top = page.scrollTop;
    this.here.list = listBox(page)?.scrollTop ?? 0;
  }

  private arrive(samePage: boolean) {
    const { step, url, back } = this.props;
    standHere();
    const page = pageBox();
    if (!page || this.here?.key === step) return;
    this.release?.();
    this.unseen = false;
    const left = placeLeft(step, url, back);
    if (!left && !samePage) page.scrollTop = 0;
    const top = left?.top ?? page.scrollTop;
    // On the same page the list follows its open row (`<IndexList>`).
    const list = left && !samePage ? left.list : null;
    this.here = rememberPlace({ key: step, url, top, list: list ?? 0 });
    if (!left) return;
    const put = () => {
      page.scrollTop = top;
      const pane = listBox(page);
      if (pane && list !== null) pane.scrollTop = list;
    };
    this.release = holdPlace(put, page, () => {
      this.release = null;
      this.unseen = page.scrollTop < top - 1;
    });
  }

  render() {
    return null;
  }
}

export function KeepPlace() {
  const { key, pathname, search, state } = useLocation();
  return <Keeper step={key} url={pathname + search} back={goesBack(state)} />;
}
